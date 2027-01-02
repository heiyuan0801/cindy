// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { StructuredDiagnosticsStatusPayload } from '../../../../shared/logUpload';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    i18n: { language: 'en' },
    t: (key: string, options?: Record<string, unknown>) => (options ? `${key} ${JSON.stringify(options)}` : key),
  }),
}));

vi.mock('@/lib/toast', () => ({ toast: { error: vi.fn(), success: vi.fn(), info: vi.fn() } }));
vi.mock('@/contexts/AuthContext', () => ({ useOptionalAuthUser: () => null }));
vi.mock('@/features/bots/chatInviteQueue', () => ({ requestPublicGroup: vi.fn() }));
vi.mock('@/hooks/useAutoUpdateSettings', () => ({ useAutoUpdateSettings: () => ({ state: { loading: false } }) }));
vi.mock('@/hooks/useAnalyticsSettings', () => ({ useAnalyticsSettings: () => ({ state: { loading: false } }) }));
const crash = vi.hoisted(() => ({
  state: { loading: false, crashAutoUploadReady: false, crashAutoUploadEnabled: false },
  confirm: vi.fn<() => Promise<boolean>>(), setCrashAutoUpload: vi.fn(),
}));
vi.mock('@/hooks/useLogUploadSettings', () => ({ useLogUploadSettings: () => crash }));
vi.mock('@/hooks/useExperimentalFeatures', () => ({ useExperimentalFlag: () => ({ enabled: false, setEnabled: vi.fn() }) }));
vi.mock('@/components/ui/confirm-dialog-provider', () => ({ useConfirmDialog: () => ({ confirm: crash.confirm }) }));
vi.mock('@/components/log-support/LogSupportActions', () => ({ OpenLogsRow: () => null, UploadLogsRow: () => null }));
vi.mock('../PiKernelVersionRow', () => ({ PiKernelVersionRow: () => null }));

import { OpenMoCrashToggle, CrashAutoUploadToggleView, StructuredDiagnosticsStatusSummary } from '../AboutSection';

function status(overrides: Partial<StructuredDiagnosticsStatusPayload> = {}): StructuredDiagnosticsStatusPayload {
  return {
    targetConfigured: true,
    enabled: true,
    pendingCount: 0,
    uploading: false,
    lastUploadedAt: null,
    lastBatchId: null,
    lastError: null,
    ...overrides,
  };
}

afterEach(() => cleanup());

describe('OpenMoCrashToggle', () => {
  it('blocks changes until ready and discards confirmations across account changes', async () => {
    const view = render(<OpenMoCrashToggle />);
    const toggle = screen.getByRole('switch') as HTMLButtonElement;
    expect(toggle.disabled).toBe(true);
    fireEvent.click(toggle);
    expect(crash.confirm).not.toHaveBeenCalled();
    crash.state = { ...crash.state, crashAutoUploadReady: true };
    view.rerender(<OpenMoCrashToggle />);
    expect(toggle.disabled).toBe(false);
    let finish!: (value: boolean) => void;
    crash.confirm.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
    fireEvent.click(toggle);
    expect(crash.confirm).toHaveBeenCalledOnce();
    crash.state = { ...crash.state, crashAutoUploadReady: false };
    view.rerender(<OpenMoCrashToggle />);
    await act(async () => { finish(true); });
    expect(crash.setCrashAutoUpload).not.toHaveBeenCalled();
    crash.state = { ...crash.state, crashAutoUploadReady: true };
    view.rerender(<OpenMoCrashToggle />);
    crash.confirm.mockResolvedValueOnce(true);
    await act(async () => { fireEvent.click(toggle); });
    expect(crash.setCrashAutoUpload).toHaveBeenCalledExactlyOnceWith(true);
  });
});

describe('StructuredDiagnosticsStatusSummary', () => {
  it('shows pending count and that nothing was sent yet', () => {
    render(<StructuredDiagnosticsStatusSummary status={status({ pendingCount: 2 })} locale="en" />);
    expect(screen.getByText(/status\.pending \{"count":2\} · settings\.about\.logUpload\.status\.noUploads/)).toBeTruthy();
  });

  it('shows the last batch and a waiting-for-network hint after a failure', () => {
    render(
      <StructuredDiagnosticsStatusSummary
        status={status({ pendingCount: 1, lastError: 'network', lastUploadedAt: Date.now(), lastBatchId: 'BATCH0000001' })}
        locale="en"
      />,
    );
    const text = screen.getByText(/status\.awaitingNetwork/).textContent ?? '';
    expect(text).toContain('"batchId":"BATCH0000001"');
  });

  it('shows uploading instead of the empty state while a batch is in flight', () => {
    render(<StructuredDiagnosticsStatusSummary status={status({ uploading: true })} locale="en" />);
    const text = screen.getByText(/status\.uploading/).textContent ?? '';
    expect(text).not.toContain('noUploads');
  });
});

describe('CrashAutoUploadToggleView', () => {
  const baseProps = {
    enabled: true,
    disabled: false,
    resetting: false,
    handleReset: async () => undefined,
    handleToggle: async () => undefined,
  };

  it('explains the pre-release default until the user chooses', () => {
    render(<CrashAutoUploadToggleView {...baseProps} customized={false} defaultSource="beta" />);
    expect(screen.getByText('settings.about.logUpload.crashAutoPrereleaseDefault')).toBeTruthy();
  });

  it('uses the regular description on stable or after a choice and renders the status footer', () => {
    render(
      <CrashAutoUploadToggleView
        {...baseProps}
        customized
        defaultSource="canary"
        footer={<div data-testid="diag-footer" />}
      />,
    );
    expect(screen.getByText('settings.about.logUpload.crashAutoDescription')).toBeTruthy();
    expect(screen.getByTestId('diag-footer')).toBeTruthy();
    expect(screen.getByRole('switch', { name: 'settings.about.logUpload.crashAutoLabel' })).toBeTruthy();
  });
});
