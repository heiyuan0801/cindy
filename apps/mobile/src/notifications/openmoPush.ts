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

export function openMoPushTargets(route = getActiveSelfHostedRelay()) {
  if (!openMo?.push || !route?.credential || !route.signing || !allowedRelay(route.baseUrl) ||
    (route.official && route.baseUrl !== openMo.relay)) return [];
  return [{ baseUrl: route.baseUrl, path, service: 'task', optional: false }];
}

export function openMoPushScope() {
  const route = getActiveSelfHostedRelay();
  const owner = getMobileAuthOwner();
  if (!route?.signing || !owner.accountKey || !openMoPushTargets(route).length) return null;
  const scope = [owner.accountKey, route.official ? 'official' : route.relayId, route.baseUrl, route.signing.deviceId];
  return bytesToHex(sha256(utf8ToBytes(JSON.stringify(scope))));
}

export function notificationScope(response: unknown) {
  const item = response as { notification?: { request?: { content?: { data?: unknown }; trigger?: { payload?: unknown } } } };
  const req = item?.notification?.request;
  for (const source of [req?.content?.data, req?.trigger?.payload]) {
    if (!source || typeof source !== 'object') continue;
    const outer = source as Record<string, unknown>;
    for (const inner of [outer, outer.data, outer.body]) {
      const scope = (inner as { openmoScope?: unknown } | null)?.openmoScope;
      if (typeof scope === 'string' && /^[a-f0-9]{64}$/.test(scope)) return scope;
    }
  }
  return null;
}

export async function deleteOpenMoPush(route: SelfHostedRelayRoute | null) {
  const target = openMoPushTargets(route)[0];
  if (!target || !route?.credential) return false;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 2500);
  try {
    const res = await fetch(target.baseUrl + target.path, {
      method: 'DELETE', headers: { Authorization: 'CindyRelay ' + route.credential },
      credentials: 'omit', redirect: 'error', signal: controller.signal,
    });
    return res.ok && !res.redirected;
  } catch { return false; }
  finally { clearTimeout(timer); }
}
