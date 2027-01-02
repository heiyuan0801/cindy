import type { CrashSignal } from '@cindy/maker-shared/openmo-crash';
import type { StructuredDiagnosticEventInput } from '@cindy/maker-shared/diagnostic-events';
import type { PreviousRunReport } from '../startup-diagnostics';

export function previousOpenMoCrashes(reports: readonly PreviousRunReport[]): CrashSignal[] {
  const seen: CrashSignal[] = [];
  for (const { kind, marker } of reports) {
    if (!marker || (kind !== 'crash-exit' && kind !== 'abnormal')) continue;
    const time = Date.parse(marker.exitedAt ?? marker.shutdownAt ?? marker.heartbeatAt);
    if (!Number.isSafeInteger(time)) continue;
    const cause = marker.shutdownReason ?? '';
    const reason = cause === 'uncaughtException' ? 'main_exception'
      : cause.startsWith('render-process-gone:') ? (cause.includes('oom') ? 'renderer_oom' : 'renderer_crash')
      : kind === 'abnormal' ? 'abnormal_exit' : 'process_exit';
    seen.push({ time, reason, version: marker.version });
  }
  return seen;
}

export function openMoRendererCrash(raw: StructuredDiagnosticEventInput, now: number): CrashSignal | null {
  if (raw.level !== 'error') return null;
  const reason = raw.category === 'react-error' ? 'js_render'
    : raw.category === 'runtime-error' && raw.code === 'RENDERER_UNCAUGHT_ERROR' ? 'js_uncaught' : null;
  if (!reason) return null;
  const meta = raw.meta && typeof raw.meta === 'object' ? raw.meta as Record<string, unknown> : {};
  return { time: now, reason, detail: meta.errorName, line: meta.line, column: meta.column };
}
