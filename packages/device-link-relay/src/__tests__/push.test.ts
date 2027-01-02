import { generateKeyPairSync } from 'node:crypto';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { parseNotice, RelayPush } from '../push';
import { createPushDelivery, notificationPayload, providerResult, type PushDelivery } from '../pushDelivery';
import { parsePushRegistration, PushTokenStore, type PushBinding } from '../pushStore';

const device = 'mac-1';
const token = 't'.repeat(60);
const registration = parsePushRegistration({ token, platform: 'android' }, 'zh-CN');
const payload = {
  title: 'private title', body: 'private body', action: { command: 'private command' },
  category: 'session-needs-reply', deepLink: '/sessions/task-1?deviceId=mac-1&resourceId=private-detail',
};
let folder: string;
let now = 0;
let tokens: PushTokenStore;
const current = () => true;
beforeEach(async () => {
  folder = await mkdtemp(path.join(os.tmpdir(), 'openmo-push-'));
  tokens = await PushTokenStore.open(folder, 'test-only-store', () => now);
});
afterEach(async () => {
  await tokens.flush();
  await rm(folder, { recursive: true, force: true });
});

it('persists protected bindings independently of online devices and moves only the current token', async () => {
  await tokens.upsert('a', 'phone', registration, current);
  const first = tokens.targets('a')[0];
  const file = path.join(folder, 'push-tokens.json');
  expect(await readFile(file, 'utf8')).not.toContain(token);
  if (process.platform !== 'win32') expect((await stat(file)).mode & 0o777).toBe(0o600);
  now += 301000;
  tokens = await PushTokenStore.open(folder, 'test-only-store', () => now);
  expect(tokens.targets('a')).toHaveLength(1);
  await tokens.upsert('b', 'other', registration, current);
  await tokens.invalidate(first);
  expect(tokens.targets('a')).toHaveLength(0);
  expect(tokens.targets('b')).toHaveLength(1);
  await tokens.remove('b', 'other', 'mismatch');
  expect(tokens.targets('b')).toHaveLength(1);
  now += 31 * 86400000;
  await tokens.sweep();
  expect(tokens.targets('b')).toHaveLength(0);
});

it('coalesces identical registrations but applies token or scope changes immediately', async () => {
  await tokens.upsert('a', 'phone', registration, current);
  const original = tokens.targets('a')[0];
  now += 30000;
  await tokens.upsert('a', 'phone', registration, current);
  expect(tokens.targets('a')[0]).toBe(original);
  const changed = { ...registration, openmoScope: 'd'.repeat(64) };
  await tokens.upsert('a', 'phone', changed, current);
  const replacement = tokens.targets('a')[0];
  expect(replacement.openmoScope).toBe(changed.openmoScope);
  await tokens.upsert('a', 'phone', { ...changed, token: 'other' + token }, current);
  await tokens.invalidate(replacement);
  expect(tokens.targets('a').map(item => item.token)).toEqual(['other' + token]);
});

it('limits APNs registration and delivery to the configured signing environment', async () => {
  const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const env = {
    OPENMO_APNS_KEY_ID: 'ABCDEFGHIJ', OPENMO_APNS_TEAM_ID: '1234567890',
    OPENMO_APNS_PRIVATE_KEY_P8: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
  };
  const invalid = vi.fn();
  const enabled = (scope?: string) => createPushDelivery({ ...env, OPENMO_APNS_ENVIRONMENT: scope }, invalid);
  for (const allowed of ['production', 'sandbox'] as const) {
    const blocked = allowed === 'production' ? 'sandbox' : 'production';
    const delivery = enabled(allowed);
    expect(delivery.configured('ios')).toBe(true);
    expect(delivery.configured('ios', allowed)).toBe(true);
    expect(delivery.configured('ios', blocked)).toBe(false);
    expect(delivery.configured('android')).toBe(false);
    expect(enabled().configured('ios', blocked)).toBe(true);
    await tokens.upsert('a', 'phone', parsePushRegistration({
      platform: 'ios', token: 'a'.repeat(64), apnsEnv: blocked,
    }), current);
    expect(await delivery.send(tokens.targets('a')[0], {
      deviceId: device, category: 'session-done', sessionId: 'test',
    })).toBe('failed');
  }
  expect(invalid).not.toHaveBeenCalled();
  expect(enabled('other').configured('ios')).toBe(false);
  expect(invalid).toHaveBeenCalledWith('apns');
});

it('disables missing providers and rejects untrusted registration values', async () => {
  const empty = createPushDelivery({}, vi.fn());
  expect(empty.configured('ios')).toBe(false);
  expect(empty.configured('android')).toBe(false);
  for (const body of [{ platform: 'ios', token, apnsEnv: 'prod' }, { platform: 'ios', token: 'a'.repeat(64), apnsEnv: 'bad' },
    { platform: 'android', token: 't'.repeat(513) }, { platform: 'android', token: 'https://invalid.example' }]) {
    expect(() => parsePushRegistration(body)).toThrow();
  }
  await expect(tokens.upsert('a', 'phone', registration, () => false)).rejects.toThrow();
});

it('selects only offline targets in the authenticated scope and limits fanout', async () => {
  const send = vi.fn<PushDelivery['send']>(async () => 'sent');
  const relay = new RelayPush(tokens, { send, configured: () => true }, () => now);
  await tokens.upsert('a', 'phone', registration, current);
  await tokens.upsert('a', 'active', { ...registration, token: 'active' + token }, current);
  await tokens.upsert('b', 'phone', { ...registration, token: 'other' + token }, current);
  const online = (id: string) => id === 'active';
  relay.notify('a', device, { ...payload, targetDeviceIds: ['missing'] }, online);
  expect(send).not.toHaveBeenCalled();
  now += 60001;
  for (let n = 0; n < 35; n++) {
    relay.notify('a', device, { ...payload, deepLink: '/sessions/task-' + n + '?deviceId=' + device }, online);
  }
  expect(send).toHaveBeenCalledTimes(30);
  for (const [target, data] of send.mock.calls) {
    expect(target.subject).toBe('a');
    expect(target.deviceId).toBe('phone');
    expect(JSON.stringify(data)).not.toContain('private');
  }
  await relay.close();
});

it('deduplicates for 30 seconds per account, receiver, source, task and category without consuming the rate window', async () => {
  const send = vi.fn<PushDelivery['send']>(async () => 'sent');
  const relay = new RelayPush(tokens, { send, configured: () => true }, () => now);
  await tokens.upsert('a', 'phone', registration, current);
  await tokens.upsert('a', 'tablet', { ...registration, token: 'tablet' + token }, current);
  await tokens.upsert('b', 'phone', { ...registration, token: 'other' + token }, current);
  const single = { ...payload, targetDeviceId: 'phone' };
  const offline = () => false;
  relay.notify('a', device, single, () => true);
  expect(send).not.toHaveBeenCalled();
  for (let i = 0; i < 40; i++) relay.notify('a', device, single, offline);
  expect(send).toHaveBeenCalledOnce();
  relay.notify('a', device, payload, offline);
  expect(send.mock.calls.map(([binding]) => binding.deviceId)).toEqual(['phone', 'tablet']);
  relay.notify('b', device, single, offline);
  relay.notify('a', device, { ...single, category: 'session-error' }, offline);
  relay.notify('a', device, { ...single, deepLink: '/sessions/task-2?deviceId=mac-1' }, offline);
  relay.notify('a', 'mac-2', { ...single, deepLink: '/sessions/task-1?deviceId=mac-2' }, offline);
  expect(send).toHaveBeenCalledTimes(6);
  now += 29999;
  relay.notify('a', device, single, offline);
  expect(send).toHaveBeenCalledTimes(6);
  now += 1;
  await relay.sweep();
  relay.notify('a', device, single, offline);
  expect(send).toHaveBeenCalledTimes(7);
  await relay.close();
});

it('rebuilds routes from safe session and sender identifiers and drops previews', () => {
  expect(parseNotice('someone-else', payload)).toBeNull();
  expect(parseNotice(device, { ...payload, deepLink: '/sessions/..%2Fsettings?deviceId=mac-1' })).toBeNull();
  const { notice } = parseNotice(device, payload)!;
  for (const platform of ['ios', 'android'] as const) {
    const binding: PushBinding = { ...registration, platform, deviceId: 'phone', subject: 'user-secret', updatedAt: now, expiresAt: now + 600 };
    const data = JSON.stringify(notificationPayload(binding, notice));
    expect(data).not.toContain('private');
    expect(data).not.toContain('user-secret');
    expect(data).toContain('/sessions/task-1?deviceId=mac-1');
  }
});

it('invalidates expired device tokens and preserves bindings on a generic payload error', async () => {
  expect(providerResult(410, '', 'ios')).toBe('invalid');
  expect(providerResult(400, '{"reason":"BadDeviceToken"}', 'ios')).toBe('invalid');
  expect(providerResult(400, '{"error":{"status":"INVALID_ARGUMENT"}}', 'android')).toBe('failed');
  expect(providerResult(503, '', 'android')).toBe('retry');
  const fcm = JSON.stringify({ error: { details: [{ '@type': 'type.googleapis.com/google.firebase.fcm.v1.FcmError', errorCode: 'UNREGISTERED' }] } });
  expect(providerResult(404, fcm, 'android')).toBe('invalid');
  await tokens.upsert('a', 'phone', registration, current);
  const push = new RelayPush(tokens, { configured: () => true, send: async () => 'invalid' }, () => now);
  push.notify('a', device, payload, () => false);
  await vi.waitFor(() => expect(tokens.targets('a')).toHaveLength(0));
  await push.close();
});
