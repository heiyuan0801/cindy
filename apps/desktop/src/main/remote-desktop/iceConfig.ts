import {
  REMOTE_DESKTOP_ICE_CONFIG_PATH,
  REMOTE_DESKTOP_ICE_CONFIG_TIMEOUT_MS,
  desktopStunServers,
  resolveDesktopIceServers,
  resolveDesktopVideoIceConfig,
  remoteDesktopVideoIcePath,
  type DesktopIceConfigDiagnostic,
  type DesktopVideoIceConfig,
} from '@cindy/device-link';
import { activeSelfHostedRelay } from '../device-link/selfHostedRelayRouting.js';
import { desktopConnectionScope } from './connectionScope';
import { isAppSessionBoundaryPending } from '../appSessionState.js';
import { deviceLinkApiFetch } from '../device-link/deviceLinkApi.desktop.js';
import { recordTurnDiagnostic } from '../log-upload/diagnosticSink';

const TURN_UNAVAILABLE_404_TTL_MS = 10 * 60_000;
let turnUnavailableCache: { key: string; until: number } | null = null;
let routeLifetime = new AbortController();

export function invalidateDesktopIce(): void {
  turnUnavailableCache = null;
  const stale = routeLifetime;
  routeLifetime = new AbortController();
  stale.abort();
}

function isTurnUnavailableCached(key: string): boolean {
  if (!turnUnavailableCache) return false;
  const remaining = turnUnavailableCache.until - Date.now();
  if (turnUnavailableCache.key !== key || remaining <= 0 || remaining > TURN_UNAVAILABLE_404_TTL_MS) {
    turnUnavailableCache = null;
    return false;
  }
  return true;
}

function iceRequest() {
  const { signal } = routeLifetime;
  const relay = activeSelfHostedRelay();
  const key = desktopConnectionScope(relay);
  const credential = relay?.credential;
  const current = () => {
    if (signal.aborted || isAppSessionBoundaryPending()) return false;
    const selected = activeSelfHostedRelay();
    return key === desktopConnectionScope(selected) && credential === selected?.credential;
  };
  const assertCurrent = () => {
    if (!current()) throw new Error('DEVICE_LINK_SCOPE_CHANGED');
  };
  const fetch = (path: string) => {
    assertCurrent();
    return deviceLinkApiFetch(path, {
      signal,
      timeoutMs: REMOTE_DESKTOP_ICE_CONFIG_TIMEOUT_MS,
      cache: 'no-store',
      redirect: 'error',
      redactErrorDetails: true,
      expectedErrors: [{ status: 404 }],
    });
  };
  const deliver = <T>(result: T): T => {
    assertCurrent();
    return result;
  };
  assertCurrent();
  return { fetch, current, deliver, cached: isTurnUnavailableCached(key) };
}

export function recordIceConfigDiagnostic(phase: 'ice-config' | 'video-ice-config', result: DesktopIceConfigDiagnostic): void {
  if (result.outcome === 'configured') return;
  if (result.outcome === 'empty' && result.status === 404) {
    turnUnavailableCache = { key: desktopConnectionScope(), until: Date.now() + TURN_UNAVAILABLE_404_TTL_MS };
    return;
  }
  recordTurnDiagnostic({
    phase,
    timeout: result.outcome === 'timeout',
    networkError: result.outcome === 'request-failed' && result.status === undefined,
    status: result.status,
    invalidResponse: result.outcome === 'invalid',
    emptyServers: result.outcome === 'empty',
    elapsedMs: result.elapsedMs,
    serverCount: result.serverCount,
  });
}

export async function loadDesktopIceServers() {
  const request = iceRequest();
  if (request.cached) return request.deliver(await Promise.resolve(desktopStunServers()));
  return request.deliver(await resolveDesktopIceServers(
    () => request.fetch(REMOTE_DESKTOP_ICE_CONFIG_PATH),
    (result) => { if (request.current()) recordIceConfigDiagnostic('ice-config', result); },
  ));
}

export async function loadDesktopVideoIceConfig(
  peerDeviceId?: string,
  diagnostic?: (result: DesktopIceConfigDiagnostic) => void,
): Promise<DesktopVideoIceConfig> {
  const request = iceRequest();
  if (request.cached) {
    const config = request.deliver(await Promise.resolve({ kind: 'stun' } as const));
    const stunServers = desktopStunServers();
    diagnostic?.({
      outcome: 'empty',
      elapsedMs: 0,
      serverCount: stunServers.length,
      turnUrlCount: 0,
      turnUdpUrlCount: 0,
      turnTcpUrlCount: 0,
      turnTlsUrlCount: 0,
      status: 404,
    });
    return config;
  }
  return request.deliver(await resolveDesktopVideoIceConfig(
    () =>
      request.fetch(
        peerDeviceId
          ? remoteDesktopVideoIcePath(peerDeviceId)
          : REMOTE_DESKTOP_ICE_CONFIG_PATH,
      ),
    (result) => {
      if (!request.current()) return;
      recordIceConfigDiagnostic('video-ice-config', result);
      diagnostic?.(result);
    },
  ));
}
