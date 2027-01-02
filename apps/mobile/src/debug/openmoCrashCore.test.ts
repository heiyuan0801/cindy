import { describe, expect, it } from 'vitest';
import { mobileCrashNow, mobileCrashSignals } from './openmoCrashCore';

describe('OpenMo mobile crash projection', () => {
  it('keeps numeric locations and exception categories without local evidence', () => {
    const reports = mobileCrashSignals({
      nativeCrashes: [{
        id: 'local-only', timestampMs: 101, reason: 'java_crash', source: 'uncaught_java', pid: 420, status: 0,
        threadName: 'private', detailTrace: '/private/path', exceptionClass: 'java.lang.NullPointerException',
        origin: '0.2.9(14)@embedded', autoReported: false,
      }],
      launchJsCrashes: [{ id: 'local-js', timestampMs: 102, kind: 'uncaught', name: 'TypeError',
        line1: 500, column1: 11, autoReported: false }],
    }, [{ time: 103, version: '0.2.10', signal: 11, index: 0 }]);
    expect(reports).toEqual([
      { time: 101, version: '0.2.9', reason: 'java_crash', detail: 'NullPointerException' },
      { time: 102, reason: 'js_uncaught', detail: 'TypeError', line: 500, column: 11 },
      { time: 103, version: '0.2.10', reason: 'native_crash', detail: 'SIGSEGV', slot: 0 },
    ]);
  });

  it('ignores general diagnostics and keeps neither JS messages nor stacks', () => {
    const event = { level: 'error', code: 'JS_RENDER_ERROR', message: 'private', stack: 'private', meta: { line: 4 } };
    expect(mobileCrashNow(event, 10)).toEqual({ reason: 'js_render', time: 10, line: 4 });
    expect(mobileCrashNow({ ...event, code: 'MEDIA_FAILURE' }, 11)).toBeNull();
  });
});
