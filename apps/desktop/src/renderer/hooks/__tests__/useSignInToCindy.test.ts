// @vitest-environment jsdom

import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  mode: 'local' as 'local' | 'cloud' | 'signed-out',
  exitLocalMode: vi.fn<() => Promise<void>>(),
  navigate: vi.fn(),
  toastError: vi.fn(),
  toastInfo: vi.fn(),
  hasOpenMo: false,
  openMoLogin: vi.fn(),
  confirm: vi.fn<(...args: unknown[]) => Promise<boolean>>(),
  schedules: [] as Array<{ status: string; source?: string }>,
  runningSnapshot: new Map<string, { isRunning: boolean }>(),
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: { count?: number }) =>
      options?.count !== undefined ? `${key}:${options.count}` : key,
  }),
}));

vi.mock('react-router-dom', () => ({
  useNavigate: () => mocks.navigate,
}));

vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({ mode: mocks.mode, exitLocalMode: mocks.exitLocalMode }),
}));

vi.mock('@/components/ui/confirm-dialog-provider', () => ({
  useOptionalConfirmDialog: () => ({ confirm: mocks.confirm }),
}));

vi.mock('@/lib/toast', () => ({
  toast: { error: mocks.toastError, info: mocks.toastInfo },
}));

vi.mock('@/hooks/useOpenMoAccount', () => ({
  hasOpenMoAccountWindow: () => mocks.hasOpenMo,
  runOpenMoAccount: mocks.openMoLogin,
}));

vi.mock('@/features/scheduler/lib/schedulerTransport', () => ({
  listSchedulesOnDevice: async () => mocks.schedules,
}));

vi.mock('@/lib/makerChatStore', () => ({
  makerChatStore: {
    getRunningSnapshot: () => mocks.runningSnapshot,
  },
}));

import { useSignInToCindy } from '../useSignInToCindy';

describe('useSignInToCindy', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.hasOpenMo = false;
    mocks.mode = 'local';
    mocks.schedules.length = 0;
    mocks.runningSnapshot.clear();
    mocks.exitLocalMode.mockResolvedValue(undefined);
  });

  it.each([undefined, '/plugins?myPlugins=1', '/plugins?share=local'])(
    'explains cloud-only actions without opening another OpenMo sign-in for %s',
    async returnTo => {
      mocks.hasOpenMo = true;
      const { result } = renderHook(() => useSignInToCindy(returnTo));
      await expect(result.current()).resolves.toBe('cancelled');
      expect(mocks.toastInfo).toHaveBeenCalledWith('openmo.cloudUnavailable');
      expect(mocks.openMoLogin).not.toHaveBeenCalled();
      expect(mocks.exitLocalMode).not.toHaveBeenCalled();
      expect(mocks.navigate).not.toHaveBeenCalled();
    },
  );

  it('still signs in to an OpenMo account from the profile and onboarding', async () => {
    mocks.hasOpenMo = true;
    mocks.openMoLogin.mockResolvedValueOnce('connected');
    const { result } = renderHook(() => useSignInToCindy(undefined, 'account'));
    await expect(result.current()).resolves.toBe('proceeded');
    expect(mocks.openMoLogin).toHaveBeenCalledWith('login');
    expect(mocks.toastInfo).not.toHaveBeenCalled();
    expect(mocks.exitLocalMode).not.toHaveBeenCalled();
    expect(mocks.navigate).not.toHaveBeenCalled();
  });

  it('asks before leaving local mode when active schedules would pause and aborts on cancel', async () => {
    mocks.schedules.push({ status: 'active', source: 'user' }, { status: 'active', source: 'bot' });
    mocks.confirm.mockResolvedValueOnce(false);
    const { result } = renderHook(() => useSignInToCindy('/plugins'));

    await act(async () => {
      await result.current();
    });

    expect(mocks.confirm).toHaveBeenCalledOnce();
    expect(mocks.confirm).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'sidebar.accountSwitcher.scheduleTitle',
        description: 'sidebar.accountSwitcher.scheduleDescription:1',
        confirmText: 'sidebar.accountSwitcher.scheduleContinue',
      }),
    );
    expect(mocks.exitLocalMode).not.toHaveBeenCalled();
    expect(mocks.navigate).not.toHaveBeenCalled();
    expect(mocks.toastError).not.toHaveBeenCalled();
  });

  it('exits local mode and navigates after confirming running task interruption', async () => {
    mocks.runningSnapshot.set('session-1', { isRunning: true });
    mocks.schedules.push({ status: 'active', source: 'user' });
    mocks.confirm.mockResolvedValueOnce(true);
    const { result } = renderHook(() => useSignInToCindy('/plugins?myPlugins=1'));

    await act(async () => {
      await result.current();
    });

    expect(mocks.confirm).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'sidebar.accountSwitcher.runningTaskTitle',
        description: 'sidebar.accountSwitcher.runningTaskWithSchedulesDescription:1',
        confirmVariant: 'destructive',
      }),
    );
    expect(mocks.exitLocalMode).toHaveBeenCalledOnce();
    expect(mocks.navigate).toHaveBeenCalledWith('/login', { state: { returnTo: '/plugins?myPlugins=1' } });
  });

  it('ignores duplicate clicks while the leave confirmation is already open', async () => {
    let resolveConfirm!: (value: boolean) => void;
    mocks.schedules.push({ status: 'active', source: 'user' });
    mocks.confirm.mockReturnValueOnce(
      new Promise<boolean>((resolve) => {
        resolveConfirm = resolve;
      }),
    );
    const { result } = renderHook(() => useSignInToCindy());

    let first!: Promise<unknown>;
    let second!: Promise<unknown>;
    await act(async () => {
      first = result.current();
      second = result.current();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(mocks.confirm).toHaveBeenCalledOnce();

    await act(async () => {
      resolveConfirm(true);
      await Promise.all([first, second]);
    });

    expect(mocks.exitLocalMode).toHaveBeenCalledOnce();
    expect(mocks.navigate).toHaveBeenCalledOnce();
  });
});
