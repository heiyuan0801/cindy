import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { createOpenMoAuthorization } from '../openmoAuthorization';

const id = 'Z'.repeat(42) + 'Q';
const grant = 'omd_' + 'A'.repeat(43);
const ticket = { request_id: id, user_code: 'M7AY-D6NR', expires_in: 300 };
const profile = { id: 5, email: 'example@example.org', username: 'Demo', balance: 0 };
const ok = (data: unknown) => Response.json({ code: 0, data });
function setup() {
  const open = vi.fn<(url: string) => Promise<void>>().mockResolvedValue(undefined);
  const focus = vi.fn();
  let stored: string | null = null;
  const write = vi.fn((value: string | null) => { stored = value; });
  const request = vi.fn<typeof fetch>();
  const models = vi.fn<NonNullable<Parameters<typeof createOpenMoAuthorization>[0]['models']>>()
    .mockImplementation(async access => access ? { modelCount: 3 } : null);
  const ports = { fetch: request, open, focus, read: () => stored, write, models };
  const handle = createOpenMoAuthorization(ports);
  return { request, open, focus, handle, write, models, ports };
}

describe('OpenMo browser handoff', () => {
  it('keeps the verifier in the main process and opens only the fixed authorization page', async () => {
    const { request, handle, open, write, focus } = setup();
    request.mockResolvedValueOnce(ok({ ...ticket, url: 'https://untrusted.invalid' }))
      .mockResolvedValueOnce(ok({ status: 'pending' }))
      .mockResolvedValueOnce(ok({ status: 'approved', token: grant, user: profile }))
      .mockResolvedValueOnce(ok(profile))
      .mockResolvedValueOnce(ok({}));
    const started = await handle('start');
    const url = 'https://openmo.dev/desktop/authorize?request_id=' + id;
    expect(started).toMatchObject({ status: 'pending', userCode: ticket.user_code, url });
    expect(open).not.toHaveBeenCalled();
    await handle('open');
    expect(open).toHaveBeenCalledWith(url);
    expect(await handle('poll')).toEqual(started);
    const result = await handle('poll');
    const readBody = (i: number) => JSON.parse(String(request.mock.calls[i][1]?.body));
    const { verifier } = readBody(2);
    expect(verifier).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(readBody(0)).toEqual({ challenge: createHash('sha256').update(verifier).digest('base64url'), model_access: true });
    expect(readBody(1)).toEqual({ verifier, request_id: id });
    expect(JSON.stringify([started, result])).not.toContain(verifier);
    expect(JSON.stringify(result)).not.toContain(grant);
    expect(result).toEqual({ status: 'connected', profile: { id: '5', email: profile.email, name: 'Demo', balance: 0 } });
    expect(focus).toHaveBeenCalledOnce();
    expect(write).toHaveBeenCalledWith(grant);
    expect(await handle('profile')).toEqual(result);
    expect(new Headers(request.mock.calls[3][1]?.headers).get('authorization')).toBe('Bearer ' + grant);
    expect(await handle('disconnect')).toEqual({ status: 'signed-out' });
    expect(write).toHaveBeenLastCalledWith(null);
    for (const [target, init] of request.mock.calls) {
      expect(String(target)).toMatch(/^https:\/\/openmo\.dev\/api\/v1\/auth\/desktop\/(start|exchange|me|logout)$/);
      expect(init).toMatchObject({ method: 'POST', redirect: 'error', credentials: 'omit' });
    }
  });

  it('restores only the approved model grant, with no model secret in the renderer', async () => {
    const { request, handle, models, ports } = setup();
    const model = { id: 7, name: 'Work', group_id: 2, group_name: 'Pro', platform: 'openai' };
    const token = 'omk.' + 'B'.repeat(43);
    request.mockResolvedValueOnce(ok(ticket))
      .mockResolvedValueOnce(ok({ status: 'approved', token: grant, user: profile, model_access: { ...model, token } }))
      .mockResolvedValueOnce(ok({ ...profile, balance: 8, model_access: model }))
      .mockResolvedValueOnce(ok({ ...profile, model_access: { ...model, group_id: 8 } }))
      .mockResolvedValueOnce(new Response(null, { status: 401 }));
    await handle('start');
    const result = await handle('poll');
    expect(result).toMatchObject({ profile: { models: { name: 'Work', group: 'Pro', count: 3, platform: 'openai' } } });
    expect(JSON.stringify(result)).not.toMatch(/omk\.|omd_/);
    expect(models).toHaveBeenCalledWith({ ...model, userId: '5', token });
    const restored = createOpenMoAuthorization(ports);
    expect(await restored('profile')).toMatchObject({ profile: { balance: 8, models: { count: 3 } } });
    expect(models).toHaveBeenCalledTimes(2);
    expect(await restored('profile')).toMatchObject({ profile: { name: 'Demo' } });
    expect(models).toHaveBeenLastCalledWith(null);
    expect(ports.read()).toBe(grant);
    expect(await restored('profile')).toEqual({ status: 'signed-out' });
    expect(ports.read()).toBeNull();
  });

  it('keeps billing links on the website without putting credentials in the URL', async () => {
    const { handle, open, request } = setup();
    await handle('open-recharge');
    await handle('view-usage');
    expect(open.mock.calls).toEqual([['https://openmo.dev/desktop/recharge'], ['https://openmo.dev/usage']]);
    expect(request).not.toHaveBeenCalled();
  });

  it('keeps the profile usable if model discovery fails and clears grants at logout', async () => {
    const { request, handle, models } = setup();
    const model = { id: 3, name: 'A', group_id: 2, group_name: 'Pro', platform: 'anthropic', token: 'omk.' + 'C'.repeat(43) };
    models.mockRejectedValueOnce(new Error('offline'));
    request.mockResolvedValueOnce(ok(ticket))
      .mockResolvedValueOnce(ok({ status: 'approved', token: grant, user: profile, model_access: model }))
      .mockResolvedValueOnce(ok({}));
    await handle('start');
    expect(await handle('poll')).toMatchObject({ status: 'connected', profile: { models: { count: 0 } } });
    expect(await handle('disconnect')).toEqual({ status: 'signed-out' });
    expect(models).toHaveBeenLastCalledWith(null);
  });

  it.each(['denied', 'expired'])('does not store a session after %s', async status => {
    const { request, handle, write } = setup();
    request.mockResolvedValueOnce(ok(ticket)).mockResolvedValueOnce(ok({ status }));
    await handle('start');
    expect(await handle('poll')).toEqual({ status });
    expect(write).not.toHaveBeenCalled();
  });

  it('revokes late approval after cancellation and never brings the app to the foreground', async () => {
    const { request, handle, write, focus } = setup();
    let approve!: (response: Response) => void;
    request.mockResolvedValueOnce(ok(ticket))
      .mockImplementationOnce(() => new Promise(resolve => { approve = resolve; }))
      .mockResolvedValueOnce(ok({}));
    await handle('start');
    const poll = handle('poll');
    await handle('cancel');
    approve(ok({ status: 'approved', token: grant, user: profile }));
    expect(await poll).toEqual({ status: 'cancelled' });
    expect(write).not.toHaveBeenCalled();
    expect(focus).not.toHaveBeenCalled();
    expect(request.mock.calls[2][0]).toBe('https://openmo.dev/api/v1/auth/desktop/logout');
  });

  it('does not launch invalid targets or expose links when the website lacks the new endpoints', async () => {
    const { request, handle, open } = setup();
    request.mockResolvedValueOnce(new Response('not deployed', { status: 404 }))
      .mockResolvedValueOnce(ok({ ...ticket, request_id: 'bad&redirect=other' }));
    expect(await handle('start')).toEqual({ status: 'unavailable' });
    expect(await handle('start')).toEqual({ status: 'unavailable' });
    expect(await handle('open')).toEqual({ status: 'expired' });
    expect(open).not.toHaveBeenCalled();
  });

  it('fetches public billing catalog and restricts subscription links to openmo.dev', async () => {
    const { request, handle, open } = setup();
    request
      .mockResolvedValueOnce(ok({
        payment_enabled: true,
        payment_balance_disabled: false,
        purchase_subscription_enabled: false,
        purchase_subscription_url: 'https://evil.invalid/steal',
        promo_code_enabled: true,
      }))
      .mockResolvedValueOnce(ok({
        groups: [
          {
            id: 2,
            name: 'Claude',
            description: 'Claude pay-as-you-go',
            platform: 'anthropic',
            subscription_type: 'standard',
            rate_multiplier: 0.3,
            peak_rate_enabled: true,
            peak_rate_multiplier: 0.45,
            models: [
              {
                name: 'claude-sonnet-4-6',
                platform: 'anthropic',
                pricing: { billing_mode: 'token', input_price: 0.000003, output_price: 0.000015 },
              },
            ],
          },
        ],
      }));
    const result = await handle('billing-catalog');
    expect(result).toEqual({
      status: 'billing-catalog',
      catalog: {
        paymentEnabled: true,
        balanceRechargeEnabled: true,
        subscriptionPurchaseEnabled: false,
        subscriptionUrl: null,
        promoCodeEnabled: true,
        groups: [
          {
            id: 2,
            name: 'Claude',
            description: 'Claude pay-as-you-go',
            platform: 'anthropic',
            subscriptionType: 'standard',
            rateMultiplier: 0.3,
            peakRateEnabled: true,
            peakRateMultiplier: 0.45,
            models: [
              {
                name: 'claude-sonnet-4-6',
                platform: 'anthropic',
                billingMode: 'token',
                inputPerMillion: 3,
                outputPerMillion: 15,
                perRequestPrice: null,
              },
            ],
          },
        ],
      },
    });
    await handle('open-subscription');
    expect(open).toHaveBeenLastCalledWith('https://openmo.dev/subscriptions');

    request
      .mockResolvedValueOnce(ok({
        payment_enabled: true,
        payment_balance_disabled: false,
        purchase_subscription_enabled: true,
        purchase_subscription_url: '/plans',
      }))
      .mockResolvedValueOnce(ok({ groups: [] }));
    const enabled = await handle('billing-catalog');
    expect(enabled).toMatchObject({
      status: 'billing-catalog',
      catalog: {
        subscriptionPurchaseEnabled: true,
        subscriptionUrl: 'https://openmo.dev/plans',
      },
    });
    await handle('open-subscription');
    expect(open).toHaveBeenLastCalledWith('https://openmo.dev/plans');
  });

  it('does not disturb an active browser authorization flow when loading billing catalog', async () => {
    const { request, handle } = setup();
    request
      .mockResolvedValueOnce(ok(ticket))
      .mockResolvedValueOnce(ok({ payment_enabled: true }))
      .mockResolvedValueOnce(ok({ groups: [] }))
      .mockResolvedValueOnce(ok({ status: 'approved', token: grant, user: profile }));
    await handle('start');
    expect(await handle('billing-catalog')).toMatchObject({ status: 'billing-catalog' });
    expect(await handle('poll')).toMatchObject({ status: 'connected', profile: { id: '5' } });
  });
});
