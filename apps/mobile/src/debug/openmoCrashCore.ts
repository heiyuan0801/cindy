import type { CrashSignal } from '@cindy/maker-shared/openmo-crash';
import type { StructuredDiagnosticEventInput } from '@cindy/maker-shared/diagnostic-events';
import type { StoredCrashDiagnosticsSnapshot } from './nativeCrashDiagnostics';

export interface AppleCrash {
  time: number;
  version: string;
  signal: number;
  index: number;
}

const signals = new Map([[4, 'SIGILL'], [5, 'SIGTRAP'], [6, 'SIGABRT'], [8, 'SIGFPE'], [9, 'SIGKILL'],
  [11, 'SIGSEGV'], [15, 'SIGTERM']]);

export function mobileCrashSignals(snapshot: StoredCrashDiagnosticsSnapshot, apple: AppleCrash[]): CrashSignal[] {
  const results: CrashSignal[] = [];
  for (const row of snapshot.nativeCrashes) {
    if (row.autoReported) continue;
    const signal = row.status === 7 ? 'SIGBUS' : signals.get(row.status);
    const version = /^(\d+\.\d+\.\d+)\(/.exec(row.origin ?? '')?.[1];
    results.push({ time: row.timestampMs, reason: row.reason, version,
      detail: row.reason === 'java_crash' ? row.exceptionClass?.split('.').pop()
        : row.reason === 'signaled' || row.reason === 'native_crash' ? signal : undefined });
  }
  for (const row of snapshot.launchJsCrashes) {
    if (row.autoReported) continue;
    results.push({ time: row.timestampMs, reason: row.kind === 'render' ? 'js_render' : 'js_uncaught',
      detail: row.name, line: row.line1, column: row.column1 });
  }
  for (const row of apple) {
    results.push({ time: row.time, reason: 'native_crash', version: /^\d+\.\d+\.\d+$/.test(row.version) ? row.version : undefined,
      detail: row.signal === 10 ? 'SIGBUS' : signals.get(row.signal), slot: row.index });
  }
  return results;
}

export function mobileCrashNow(event: StructuredDiagnosticEventInput, time: number): CrashSignal | null {
  const reason = event.code === 'JS_RENDER_ERROR' ? 'js_render' : event.code === 'JS_UNCAUGHT_ERROR' ? 'js_uncaught' : null;
  if (!reason || event.level !== 'error') return null;
  const meta = event.meta && typeof event.meta === 'object' ? event.meta as Record<string, unknown> : {};
  return { time, reason, detail: meta.errorName, line: meta.line, column: meta.column };
}
