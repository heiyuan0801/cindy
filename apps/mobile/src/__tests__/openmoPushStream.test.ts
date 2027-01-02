import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { setMobileAuthOwner } from '@/auth/authOwnerGeneration';
import { setActiveSelfHostedRelay, type SelfHostedRelayRoute } from '@/device-link/selfHostedRelayRouting';
import { notificationScope, openMoPushScope, openMoPushTargets, openMoStreamStatus, reportOpenMoStream } from '@/notifications/openmoPush';
import { OpenMoTaskStream } from '@/notifications/openmoPushStream';
import { parseNotificationResponseDeepLink } from '@/notifications/pushRegistrationModel';

const config = vi.hoisted(() => ({ relay: 'https://relay.openmo.dev', push: false, androidPushStream: true }));
vi.mock('@/config/openmo', () => ({
  openMo: config, allowedRelay: (base: string) => [config.relay, 'https://private.example'].includes(base),
}));
vi.mock('@/config/env', () => ({ setDeviceLinkApiBaseOverride: vi.fn() }));
vi.mock('@/session/mobileColdStartCache', () => ({ coldStartRelayKey: vi.fn(), setColdStartRelayRoute: vi.fn() }));

const device = {
  official: true, relayId: 'account', name: 'Relay', baseUrl: config.relay, credential: 'c'.repeat(43),
  signing: { deviceId: 'phone', ownerPublicKey: 'key', seed: 'fixture' },
} satisfies SelfHostedRelayRoute;
const native = { configureOpenMoStream: vi.fn(async () => undefined), stopOpenMoStream: vi.fn(async () => undefined) };
const path = '/api/device-link/push-stream/token';
const copy = { title: 'OpenMo', stopLabel: 'Stop', language: 'en' };
const token = 'omps_' + 'a'.repeat(43);
const day = 86400000;
let now = 0;
let allowed = true;
let active = true;
const request = vi.fn<typeof fetch>();
let controller: OpenMoTaskStream;
const authorize = (key = token) => Response.json({ token: key, expiresAt: now + 7 * day });

beforeEach(() => {
  vi.clearAllMocks();
  config.push = false;
  setMobileAuthOwner('42');
  setActiveSelfHostedRelay(device);
  now = day;
  active = allowed = true;
  request.mockReset().mockImplementation(async (_, init) =>
    init?.method === 'POST' ? authorize() : new Response(null, { status: 204 }));
  vi.stubGlobal('fetch', request);
  controller = new OpenMoTaskStream(native, async () => allowed, () => active, () => now);
});

afterEach(async () => {
  await controller.stop();
  setActiveSelfHostedRelay(null);
  setMobileAuthOwner(null);
  vi.unstubAllGlobals();
});

it('exchanges a relay credential for a stream-only ticket without cloud push or chat, then rotates only in the foreground', async () => {
  const scope = openMoPushScope();
  expect(scope).toMatch(/^[a-f0-9]{64}$/);
  expect(openMoPushTargets()).toEqual([]);
  await controller.refresh(copy);
  expect(request).toHaveBeenCalledExactlyOnceWith(config.relay + path, expect.objectContaining({
    method: 'POST', credentials: 'omit', redirect: 'error',
    headers: expect.objectContaining({ Authorization: 'CindyRelay ' + device.credential }),
    body: JSON.stringify({ openmoScope: scope }),
  }));
  expect(native.configureOpenMoStream).toHaveBeenCalledExactlyOnceWith({ ...copy, token, scope, base: config.relay });
  expect(openMoStreamStatus()).toBe('connecting');
  controller.state('x'.repeat(64), true);
  expect(openMoStreamStatus()).toBe('connecting');
  controller.state(scope!, true);
  expect(openMoStreamStatus()).toBe('online');
  now += day - 1;
  await controller.refresh(copy);
  now += 2;
  active = false;
  await controller.refresh(copy);
  expect(request).toHaveBeenCalledTimes(1);
  active = true;
  await controller.wake(copy);
  expect(request).toHaveBeenCalledTimes(2);
  expect(native.configureOpenMoStream).toHaveBeenCalledTimes(2);
  allowed = false;
  await controller.refresh(copy);
  expect(native.stopOpenMoStream).toHaveBeenCalledOnce();
  expect(request).toHaveBeenLastCalledWith(config.relay + path, expect.objectContaining({
    method: 'DELETE', headers: { Authorization: 'CindyPush ' + token },
  }));
  expect(openMoStreamStatus()).toBe('idle');
});

it('waits for a foreground wake after the native service rejects its ticket', async () => {
  await controller.refresh(copy);
  await controller.refresh(copy, true);
  expect(openMoStreamStatus()).toBe('unavailable');
  await controller.refresh(copy);
  expect(native.configureOpenMoStream).toHaveBeenCalledOnce();
  await controller.wake(copy);
  expect(native.configureOpenMoStream).toHaveBeenCalledTimes(2);
});

it('revokes the old stream when selecting a private server, never forwarding a ticket or device secret between hosts', async () => {
  await controller.refresh(copy);
  const scope = openMoPushScope();
  const route = { ...device, official: undefined, baseUrl: 'https://private.example', credential: 'p'.repeat(43) };
  setActiveSelfHostedRelay(route);
  expect(openMoPushScope()).not.toBe(scope);
  await controller.refresh(copy);
  expect(request.mock.calls[1]?.[0]).toBe(config.relay + path);
  expect(request.mock.calls[1]?.[1]?.method).toBe('DELETE');
  expect(request.mock.calls[2]?.[0]).toBe(route.baseUrl + path);
  expect(JSON.stringify(request.mock.calls[2])).not.toContain(device.credential);
  expect(JSON.stringify(request.mock.calls[2])).not.toContain(token);
  expect(native.configureOpenMoStream).toHaveBeenCalledTimes(2);
});

it.each(['oma_', 'omd_', 'omrt_', 'omps_'])('does not exchange %s credentials or start on a shared route', async prefix => {
  setActiveSelfHostedRelay({ ...device, credential: prefix + 'x'.repeat(43) });
  await controller.refresh(copy);
  setActiveSelfHostedRelay({ ...device, shared: { ownerName: 'shared' } });
  await controller.refresh(copy);
  expect(request).not.toHaveBeenCalled();
  expect(native.configureOpenMoStream).not.toHaveBeenCalled();
});

it.each(['signout', 'switch', 'background', 'stop'])('discards and revokes late issuance after %s', async mode => {
  const response = Promise.withResolvers<Response>();
  const pending = Promise.withResolvers<void>();
  request.mockImplementationOnce(async () => { pending.resolve(); return response.promise; });
  const done = controller.refresh(copy);
  await pending.promise;
  if (mode === 'signout') setMobileAuthOwner(null);
  if (mode === 'switch') setMobileAuthOwner('57');
  if (mode === 'background') active = false;
  if (mode === 'stop') await controller.stop();
  response.resolve(authorize());
  await done;
  expect(native.configureOpenMoStream).not.toHaveBeenCalled();
  expect(request).toHaveBeenCalledTimes(2);
  expect(request.mock.calls[1]?.[1]?.method).toBe('DELETE');
});

it('never retries an unsupported relay in a tight loop, and never passes another credential type to native code', async () => {
  request.mockResolvedValueOnce(new Response(null, { status: 404 })).mockResolvedValueOnce(authorize('oma_' + 'x'.repeat(43)));
  await controller.refresh(copy);
  await controller.refresh(copy);
  expect(request).toHaveBeenCalledTimes(1);
  now += 60001;
  await controller.refresh(copy);
  expect(request).toHaveBeenCalledTimes(2);
  expect(native.configureOpenMoStream).not.toHaveBeenCalled();
});

it('binds task notification navigation to the current account and relay', () => {
  const openmoScope = openMoPushScope();
  const deepLink = '/sessions/abc?deviceId=computer';
  const body = { deepLink, openmoScope, sessionId: 'abc', deviceId: 'computer', category: 'session-done' };
  const response = { notification: { request: { content: { data: { body } } } } };
  expect(notificationScope(response, deepLink)).toBe(openmoScope);
  expect(notificationScope(response, '/sessions/other?deviceId=computer')).toBeNull();
  for (const change of [{ deviceId: 'other' }, { sessionId: '../settings' }, { category: 'chat-message' }, { openmoScope: null }]) {
    const notification = { request: { content: { data: { openmoScope, body: { ...body, ...change } } } } };
    expect(notificationScope({ notification }, deepLink)).toBeNull();
  }
  expect(notificationScope({ notification: { request: { trigger: { payload: body } } } }, deepLink)).toBe(openmoScope);
  expect(parseNotificationResponseDeepLink(response)).toBe(deepLink);
  reportOpenMoStream(openmoScope, 'online');
  setMobileAuthOwner('43');
  expect(notificationScope(response, deepLink)).not.toBe(openMoPushScope());
  expect(openMoStreamStatus()).toBe('idle');
});
