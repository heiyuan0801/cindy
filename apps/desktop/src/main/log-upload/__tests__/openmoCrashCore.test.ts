import { describe, expect, it } from 'vitest';
import { openMoRendererCrash, previousOpenMoCrashes } from '../openmoCrashCore';
import type { PreviousRunReport, RunMarker } from '../../startup-diagnostics';

const marker: RunMarker = {
  pid: 1, version: '0.2.13', state: 'exited', startedAt: '2027-01-02T01:00:00Z',
  heartbeatAt: '2027-01-02T01:02:00Z', heartbeatIntervalMs: 30000,
};
function run(kind: PreviousRunReport['kind'], shutdownReason?: string): PreviousRunReport {
  return { kind, marker: { ...marker, shutdownReason }, file: '/private/user.json' };
}

describe('OpenMo desktop crashes', () => {
  it('separates unexpected exits from crashes and excludes normal or uncertain shutdowns', () => {
    const signals = previousOpenMoCrashes([
      run('clean'), run('ended-asleep'), run('shutdown-incomplete'), run('corrupt'),
      run('abnormal'), run('crash-exit', 'uncaughtException'), run('crash-exit', 'render-process-gone:oom'),
      run('crash-exit', 'render-process-gone:crashed'), run('crash-exit', 'secret'),
    ]);
    expect(signals.map(v => v.reason)).toEqual([
      'abnormal_exit', 'main_exception', 'renderer_oom', 'renderer_crash', 'process_exit',
    ]);
    expect(JSON.stringify(signals)).not.toMatch(/private|secret|user|pid/);
  });

  it('takes only renderer failure codes and numeric locations from the existing IPC input', () => {
    const input = { level: 'error', category: 'runtime-error', code: 'RENDERER_UNCAUGHT_ERROR',
      message: 'secret', route: '/private', stack: 'password', meta: { line: 5, column: 6, errorName: 'TypeError' } };
    expect(openMoRendererCrash(input, 42)).toEqual({ time: 42, reason: 'js_uncaught', detail: 'TypeError', line: 5, column: 6 });
    expect(openMoRendererCrash({ ...input, category: 'react-error' }, 42)?.reason).toBe('js_render');
    expect(openMoRendererCrash({ ...input, category: 'transport-issue' }, 42)).toBeNull();
    expect(openMoRendererCrash({ ...input, level: 'warn' }, 42)).toBeNull();
    expect(openMoRendererCrash({ ...input, code: 'LOG' }, 42)).toBeNull();
  });
});
