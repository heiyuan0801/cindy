// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { OpenMoBrowserAction, OpenMoBrowserResult } from '../../../shared/openmoAccount';

const connected = { status: 'connected' as const, profile: { id: '9', name: 'Demo', email: 'demo@example.test', balance: 0 } };
const pending = { status: 'pending' as const, userCode: 'MOCK-CODE', url: 'https://openmo.dev/desktop/authorize?request_id=fixture', expiresAt: Date.now() + 300000 };
const request = vi.fn<(action: OpenMoBrowserAction) => Promise<OpenMoBrowserResult>>();
const form = vi.fn<(action: string) => Promise<typeof connected>>().mockResolvedValue(connected);
const copy = vi.fn<(link: string) => Promise<void>>().mockResolvedValue(undefined);
beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('navigator', { clipboard: { writeText: copy } });
  Object.defineProperty(window, 'electronAPI', { configurable: true, value: { openMoAccount: form, openMoAuthorization: request } });
  request.mockImplementation(async action => action === 'poll' || action === 'profile' ? connected :
    action === 'disconnect' ? { status: 'signed-out' } : pending);
});
afterEach(() => {
  localStorage.clear();
  vi.clearAllMocks();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it.each(['login', 'link'] as const)('handles %s then restores the correct profile without exposing credentials', async action => {
  const { runOpenMoAccount } = await import('../useOpenMoAccount');
  const ready = runOpenMoAccount(action);
  await vi.advanceTimersByTimeAsync(2001);
  expect(await ready).toBe('connected');
  expect(request.mock.calls.map(args => args[0])).toEqual(action === 'login' ? ['start', 'open', 'poll'] : ['start', 'poll']);
  expect(copy).toHaveBeenCalledTimes(action === 'login' ? 0 : 1);
  if (action === 'link') expect(copy).toHaveBeenCalledWith(pending.url);
  expect(await runOpenMoAccount('restore')).toBe('connected');
  expect(request).toHaveBeenLastCalledWith('profile');
  expect(await runOpenMoAccount('logout')).toBe('signed-out');
  expect(request).toHaveBeenLastCalledWith('disconnect');
  expect(form).not.toHaveBeenCalled();
});

it('offers password login when the website has not deployed authorization', async () => {
  const { runOpenMoAccount, openMoDialogActions } = await import('../useOpenMoAccount');
  request.mockResolvedValueOnce({ status: 'unavailable' });
  const ready = runOpenMoAccount('login');
  await vi.advanceTimersByTimeAsync(1);
  openMoDialogActions.onPassword();
  expect(await ready).toBe('connected');
  expect(form).toHaveBeenCalledWith('login');
  await runOpenMoAccount('restore');
  expect(form).toHaveBeenLastCalledWith('restore');
});

it('cancels pending polling when the user closes the dialog', async () => {
  const { runOpenMoAccount, openMoDialogActions } = await import('../useOpenMoAccount');
  const ready = runOpenMoAccount('login');
  await vi.advanceTimersByTimeAsync(1);
  openMoDialogActions.onCancel();
  expect(await ready).toBe('cancelled');
  await vi.advanceTimersByTimeAsync(5000);
  expect(request.mock.calls.map(args => args[0])).toEqual(['start', 'open', 'cancel']);
});

it('routes approved password sessions to the account API and billing pages, stopping refresh after logout', async () => {
  const { runOpenMoAccount, refreshOpenMoAccount } = await import('../useOpenMoAccount');
  const password = { ...connected, desktopSession: true };
  form.mockResolvedValueOnce(password);
  expect(await runOpenMoAccount('password')).toBe('connected');
  request.mockResolvedValueOnce({ status: 'cancelled' });
  await runOpenMoAccount('recharge');
  request.mockResolvedValueOnce({ status: 'cancelled' });
  await runOpenMoAccount('usage');
  await Promise.all([refreshOpenMoAccount(), refreshOpenMoAccount()]);
  await runOpenMoAccount('logout');
  await refreshOpenMoAccount();
  expect(request.mock.calls.map(([action]) => action)).toEqual(['open-recharge', 'view-usage', 'profile', 'disconnect']);
});

it('fetches billing catalog and routes subscription link through browser authorization handler', async () => {
  const { fetchOpenMoBillingCatalog, runOpenMoAccount } = await import('../useOpenMoAccount');
  const catalog = {
    paymentEnabled: true,
    balanceRechargeEnabled: true,
    subscriptionPurchaseEnabled: false,
    subscriptionUrl: null,
    promoCodeEnabled: true,
    groups: [],
  };
  request.mockResolvedValueOnce({ status: 'billing-catalog', catalog });
  expect(await fetchOpenMoBillingCatalog()).toEqual(catalog);
  request.mockResolvedValueOnce({ status: 'cancelled' });
  expect(await runOpenMoAccount('subscriptions')).toBe('cancelled');
  expect(request.mock.calls.map(([action]) => action)).toEqual(['billing-catalog', 'open-subscription']);
});
