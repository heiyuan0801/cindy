import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { setMobileAuthOwner } from '@/auth/authOwnerGeneration';
import { setActiveSelfHostedRelay, type SelfHostedRelayRoute } from '@/device-link/selfHostedRelayRouting';
import { notificationScope, openMoPushAvailable, openMoPushScope, openMoPushTargets } from '@/notifications/openmoPush';
import {
  enablePushNotifications, hasConfirmedPushRegistration, isPushSupported, syncPushRegistration, unregisterPushTokenBestEffort, type AuthedApiFetch,
} from '@/notifications/pushNotifications';

const fixture = vi.hoisted(() => ({
  platform: { OS: 'ios' }, nativeToken: vi.fn(),
  config: { origin: 'https://openmo.dev', relay: 'https://relay.openmo.dev', push: true, androidPushStream: false },
  token: 'a'.repeat(64), permission: 'granted', storage: new Map<string, string>(),
}));
vi.mock('expo-constants', () => ({ default: { expoConfig: { extra: { openmo: fixture.config } } } }));
vi.mock('@/config/openmo', () => ({
  openMo: fixture.config,
  allowedRelay: (base: string) => [fixture.config.relay, 'https://private.example'].includes(base),
}));
vi.mock('react-native', () => ({ Platform: fixture.platform }));
vi.mock('@react-native-async-storage/async-storage', () => ({ default: {
  getItem: async (key: string) => fixture.storage.get(key) ?? null,
  setItem: async (key: string, val: string) => { fixture.storage.set(key, val); },
  removeItem: async (key: string) => { fixture.storage.delete(key); },
} }));
vi.mock('@/notifications/nativeNotifications', () => ({ default: {
  getPermissionsAsync: async () => ({ status: fixture.permission, canAskAgain: false }),
  getDevicePushTokenAsync: async () => { fixture.nativeToken(); return { data: fixture.token }; },
} }));
vi.mock('@/notifications/nativePushEnvironment', () => ({ readIosPushEnvironment: async () => 'production' }));
vi.mock('@/notifications/notificationBadge', () => ({ clearNotificationBadge: async () => {} }));
vi.mock('@/i18n', () => ({ i18n: { language: 'zh-CN' } }));
vi.mock('@/debug/mobileDebugLog', () => ({ mobileDebugLog: vi.fn() }));
vi.mock('@/config/devServerEnvironment', () => ({ getDevServerEnvironment: () => 'release' }));
vi.mock('@/config/env', () => ({
  AUTH_REGION: 'global', BUILD_AUTH_REGION: 'global', getActiveMobileSessionRealm: () => 'global',
  getMobileEndpointForRealm: () => { throw new Error('Unexpected regional API'); },
  setDeviceLinkApiBaseOverride: vi.fn(),
}));
vi.mock('@/session/mobileColdStartCache', () => ({ coldStartRelayKey: vi.fn(), setColdStartRelayRoute: vi.fn() }));
vi.mock('@/session/homeViewPreferenceStore', () => ({ readHomeViewPreferences: async () => ({}) }));
vi.mock('@/widgets/agentActivity', () => ({
  hasActiveMobileLiveActivityFilters: () => false, resolveMobileLiveActivityFilterScope: () => ({}),
}));

function route(official: boolean): SelfHostedRelayRoute {
  return { ...(official ? { official: true } : {}), relayId: official ? 'account' : 'private', name: 'Relay',
    baseUrl: official ? fixture.config.relay : 'https://private.example', credential: 'device-credential',
    signing: { deviceId: 'phone', ownerPublicKey: 'key', seed: 'seed' } };
}

beforeEach(() => {
  fixture.platform.OS = 'ios';
  fixture.config.push = true;
  fixture.config.androidPushStream = false;
  fixture.nativeToken.mockClear();
  fixture.permission = 'granted';
  fixture.storage.clear();
  setMobileAuthOwner('42');
});
afterEach(() => {
  setMobileAuthOwner(null);
  setActiveSelfHostedRelay(null);
  vi.unstubAllGlobals();
});

it.each(['logout', 'disable'])('supports a stream-only Android build and removes both registrations on %s after restarting', async (action) => {
  fixture.platform.OS = 'android';
  fixture.config.push = false;
  fixture.config.androidPushStream = true;
  const selected = route(true);
  setActiveSelfHostedRelay(selected);
  const apiFetch = vi.fn();
  const network = vi.fn(async () => new Response(null, { status: 204 }));
  vi.stubGlobal('fetch', network);
  expect(isPushSupported()).toBe(true);
  const onEnabled = vi.fn();
  await expect(enablePushNotifications({ apiFetch, onEnabled })).resolves.toBe('local-only');
  expect(onEnabled).toHaveBeenCalledOnce();
  expect(fixture.nativeToken).not.toHaveBeenCalled();
  expect(network).not.toHaveBeenCalled();
  expect(openMoPushTargets()).toEqual([]);
  expect(openMoPushScope()).toMatch(/^[a-f0-9]{64}$/);
  if (action === 'logout') await unregisterPushTokenBestEffort('oma_fixture');
  else await syncPushRegistration({ enabled: false, apiFetch });
  expect(network).toHaveBeenCalledTimes(2);
  for (const endpoint of ['push-token', 'push-stream/token']) {
    expect(network).toHaveBeenCalledWith(selected.baseUrl + '/api/device-link/' + endpoint, expect.objectContaining({
      method: 'DELETE', headers: { Authorization: 'CindyRelay ' + selected.credential }, redirect: 'error',
    }));
  }
  expect(apiFetch).not.toHaveBeenCalled();
  expect(JSON.stringify(network.mock.calls)).not.toContain('oma_fixture');
});

it('disables both transports unless the app and an active route are ready', async () => {
  const api = vi.fn();
  expect(openMoPushTargets()).toEqual([]);
  expect(await syncPushRegistration({ enabled: true, apiFetch: api })).toBe('local-only');
  fixture.config.push = false;
  setActiveSelfHostedRelay(route(true));
  expect(await syncPushRegistration({ enabled: true, apiFetch: api })).toBe('unsupported');
  expect(openMoPushTargets()).toEqual([]);
  expect(api).not.toHaveBeenCalled();
});

it.each([true, false])('only registers with the selected relay (official %s)', async official => {
  const selected = route(official);
  setActiveSelfHostedRelay(selected);
  const api = vi.fn(async () => ({ accepted: true, deliveryConfigured: true }));
  expect(await syncPushRegistration({ enabled: true, apiFetch: api as AuthedApiFetch })).toBe('registered');
  expect(api).toHaveBeenCalledExactlyOnceWith('/api/device-link/push-token', expect.objectContaining({
    baseUrl: selected.baseUrl, method: 'PUT', body: {
      platform: 'ios', token: fixture.token, apnsEnv: 'production', openmoScope: openMoPushScope(),
    },
  }));
  expect(openMoPushAvailable()).toBe(true);
  const network = vi.fn<typeof fetch>(async () => new Response(null, { status: 204 }));
  vi.stubGlobal('fetch', network);
  await unregisterPushTokenBestEffort('website-credential', 'global');
  expect(network).toHaveBeenCalledExactlyOnceWith(selected.baseUrl + '/api/device-link/push-token', expect.objectContaining({
    method: 'DELETE', redirect: 'error', headers: { Authorization: 'CindyRelay device-credential' },
  }));
  expect(JSON.stringify(network.mock.calls)).not.toContain('website-credential');
});

it('does not report a legacy 204 or unconfigured provider as a working subscription', async () => {
  setActiveSelfHostedRelay(route(true));
  for (const response of [null, { accepted: false, deliveryConfigured: false }]) {
    const api: AuthedApiFetch = async <T>() => response as T;
    expect(await syncPushRegistration({ enabled: true, apiFetch: api })).toBe('local-only');
    expect(hasConfirmedPushRegistration()).toBe(false);
    expect(openMoPushAvailable()).toBe(false);
  }
});

it('removes the binding if system permission is revoked after a successful registration', async () => {
  setActiveSelfHostedRelay(route(true));
  const apiFetch: AuthedApiFetch = async <T>() => ({ accepted: true, deliveryConfigured: true }) as T;
  fixture.storage.set('cindy.push.enabled', '1');
  expect(await syncPushRegistration({ enabled: true, apiFetch })).toBe('registered');
  fixture.permission = 'denied';
  const network = vi.fn<typeof fetch>(async () => new Response(null, { status: 204 }));
  vi.stubGlobal('fetch', network);
  expect(await syncPushRegistration({ enabled: true, apiFetch, skipConfirmed: true })).toBe('permission-denied');
  expect(network).toHaveBeenCalledExactlyOnceWith(fixture.config.relay + '/api/device-link/push-token',
    expect.objectContaining({ method: 'DELETE', headers: { Authorization: 'CindyRelay device-credential' } }));
  expect(hasConfirmedPushRegistration()).toBe(false);
  expect(openMoPushAvailable()).toBe(false);
});

it('cancels by device without depending on the current native push token', async () => {
  setActiveSelfHostedRelay(route(false));
  const api = vi.fn(async () => ({ accepted: true, deliveryConfigured: true }));
  const apiFetch = api as AuthedApiFetch;
  await syncPushRegistration({ enabled: true, apiFetch });
  expect(await syncPushRegistration({ enabled: false, apiFetch })).toBe('unregistered');
  expect(api.mock.calls.at(-1)).toEqual(['/api/device-link/push-token', {
    method: 'DELETE', baseUrl: 'https://private.example', headers: { 'Accept-Language': 'zh-CN' },
  }]);
  expect(openMoPushAvailable()).toBe(false);
});

it('isolates notification taps across accounts and relay switches', () => {
  setActiveSelfHostedRelay(route(true));
  const scope = openMoPushScope();
  expect(scope).toMatch(/^[a-f0-9]{64}$/);
  expect(notificationScope({ notification: { request: { content: { data: { openmoScope: scope } } } } })).toBe(scope);
  setActiveSelfHostedRelay(route(false));
  expect(openMoPushScope()).not.toEqual(scope);
  setActiveSelfHostedRelay(route(true));
  setMobileAuthOwner('43');
  expect(openMoPushScope()).not.toEqual(scope);
});
