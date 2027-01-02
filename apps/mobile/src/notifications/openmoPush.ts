import { sha256 } from '@noble/hashes/sha256';
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils';
import { getMobileAuthOwner } from '@/auth/authOwnerGeneration';
import { allowedRelay, openMo } from '@/config/openmo';
import { getActiveSelfHostedRelay, type SelfHostedRelayRoute } from '@/device-link/selfHostedRelayRouting';

const path = '/api/device-link/push-token';
let readiness: { scope: string | null; available: boolean } | null = null;
const watchers = new Set<() => void>();

export function onOpenMoPushChange(listener: () => void) {
  watchers.add(listener);
  return () => { watchers.delete(listener); };
}

export function reportOpenMoPush(available: boolean) {
  readiness = { scope: openMoPushScope(), available };
  for (const callback of watchers) callback();
}

export function openMoPushAvailable() {
  return !!readiness?.scope && readiness.available && readiness.scope === openMoPushScope();
}

export function notificationRoute(route = getActiveSelfHostedRelay()) {
  if (!openMo || !route?.credential || !route.signing || !allowedRelay(route.baseUrl) ||
      route.shared || route.agentNetOnly || /^(?:oma|omd|omps|omrt)_/.test(route.credential) ||
      (route.official && route.baseUrl !== openMo.relay)) return null;
  return route;
}

export function openMoPushTargets(route = getActiveSelfHostedRelay()) {
  if (!openMo?.push || !route || !notificationRoute(route)) return [];
  return [{ baseUrl: route.baseUrl, path, service: 'task', optional: false }];
}

export function openMoPushScope() {
  const route = getActiveSelfHostedRelay();
  const owner = getMobileAuthOwner();
  if ((!openMo?.push && !openMo?.androidPushStream) || !route?.signing || !owner.accountKey || owner.switching || !notificationRoute(route)) return null;
  const scope = [owner.accountKey, route.official ? 'official' : route.relayId, route.baseUrl, route.signing.deviceId];
  return bytesToHex(sha256(utf8ToBytes(JSON.stringify(scope))));
}

export type OpenMoStreamStatus = 'idle' | 'connecting' | 'online' | 'unavailable';
let direct: { scope: string | null; status: OpenMoStreamStatus } = { scope: null, status: 'idle' };

export function reportOpenMoStream(scope: string | null, status: OpenMoStreamStatus) {
  if (direct.scope === scope && direct.status === status) return;
  direct = { scope, status };
  for (const callback of watchers) callback();
}

export function openMoStreamStatus(): OpenMoStreamStatus {
  return direct.scope && direct.scope === openMoPushScope() ? direct.status : 'idle';
}

export function notificationScope(response: unknown, route?: string | null) {
  const item = response as { notification?: { request?: { content?: { data?: unknown }; trigger?: { payload?: unknown } } } };
  const req = item?.notification?.request;
  for (const source of [req?.content?.data, req?.trigger?.payload]) {
    if (!source || typeof source !== 'object') continue;
    const outer = source as Record<string, unknown>;
    for (const inner of [outer, outer.data, outer.body]) {
      if (!inner || typeof inner !== 'object') continue;
      const { openmoScope: scope, category, sessionId, deviceId, deepLink } = inner as Record<string, unknown>;
      if (typeof scope !== 'string' || !/^[a-f0-9]{64}$/.test(scope)) continue;
      if (route === undefined) return scope;
      if (category !== 'session-done' && category !== 'session-error' && category !== 'session-needs-reply') continue;
      if (typeof sessionId !== 'string' || typeof deviceId !== 'string' ||
        !/^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/.test(sessionId) || !/^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/.test(deviceId)) continue;
      if (route === deepLink && route === '/sessions/' + encodeURIComponent(sessionId) + '?deviceId=' + encodeURIComponent(deviceId)) return scope;
    }
  }
  return null;
}

async function deleteRegistration(route: SelfHostedRelayRoute | null, endpoint: string) {
  if (!notificationRoute(route) || !route?.credential) return false;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 2500);
  try {
    const res = await fetch(route.baseUrl + endpoint, {
      method: 'DELETE', headers: { Authorization: 'CindyRelay ' + route.credential },
      credentials: 'omit', redirect: 'error', signal: controller.signal,
    });
    return res.ok && !res.redirected;
  } catch { return false; }
  finally { clearTimeout(timer); }
}

export function deleteOpenMoPush(route: SelfHostedRelayRoute | null) {
  return openMo?.push ? deleteRegistration(route, path) : Promise.resolve(false);
}

export function deleteOpenMoStream(route: SelfHostedRelayRoute | null) {
  return openMo?.androidPushStream ? deleteRegistration(route, '/api/device-link/push-stream/token') : Promise.resolve(true);
}

export async function removeOpenMoRegistrations(route: SelfHostedRelayRoute | null) {
  const [system, stream] = await Promise.all([deleteRegistration(route, path), deleteOpenMoStream(route)]);
  return system && stream;
}
