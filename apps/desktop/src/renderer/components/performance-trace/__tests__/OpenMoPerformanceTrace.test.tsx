// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import type { PerformanceTraceState } from '../../../../shared/performanceTrace';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { resolvedLanguage: 'en' } }),
}));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('keeps local performance files and new recordings available without an OpenMo upload action', async () => {
  vi.stubGlobal('__OPENMO_DESKTOP__', true);
  const { PerformanceTrace: OpenMoTrace } = await import('@/components/performance-trace/PerformanceTrace');
  const ready: PerformanceTraceState = {
    phase: 'ready',
    startedAt: null,
    reportId: 'ABCD-EFGH',
    uploaded: false,
    partial: false,
    durationMs: 3000,
  };
  const command = vi.fn<(action: string) => Promise<PerformanceTraceState>>().mockResolvedValue(ready);
  vi.stubGlobal('electronAPI', {
    performanceTrace: {
      command,
      onState(listener: (state: PerformanceTraceState) => void) {
        listener(ready);
        return () => {};
      },
    },
  });
  const user = userEvent.setup();
  render(<OpenMoTrace />);
  expect(await screen.findByRole('button', { name: 'performanceTrace.new' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'performanceTrace.submit' })).toBeNull();
  expect(screen.queryByRole('textbox')).toBeNull();
  await user.click(screen.getByRole('button', { name: 'performanceTrace.keepLocal' }));
  expect(command).toHaveBeenCalledWith('show-local', undefined);
  expect(command.mock.calls.map(([action]) => action)).toEqual(['state', 'show-local']);
});
