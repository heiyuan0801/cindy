import { EventEmitter } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import type { ServerResponse } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { RelayPush } from '../push';
import { PushStreams } from '../pushStream';
import { PushTokenStore } from '../pushStore';
import type { PushDelivery } from '../pushDelivery';

const scope = 'a'.repeat(64);
let now: number;
let folder: string;
let store: PushTokenStore;
let streams: PushStreams;
let relay: RelayPush;
const send = vi.fn<PushDelivery['send']>(async () => 'sent');
const current = () => true;
const offline = () => false;
const issue = (deviceId = 'phone', account = 'account') =>
  streams.issue(account, deviceId, scope, 'en', current).then(({ token }) => 'CindyPush ' + token);

function listen(header: string, after = '', online = false, slow = false) {
  const res = Object.assign(new EventEmitter(), {
    writeHead: vi.fn(), write: vi.fn((_text: string) => !slow),
    destroy: vi.fn(() => { res.emit('close'); }),
  });
  streams.listen(res as unknown as ServerResponse, header, new URLSearchParams(after), () => online);
  return res;
}

beforeEach(async () => {
  send.mockClear();
  now = 1000;
  folder = await mkdtemp(path.join(os.tmpdir(), 'openmo-stream-'));
  store = await PushTokenStore.open(folder, 'fixture', () => now);
  streams = new PushStreams(await PushTokenStore.open(folder, 'fixture', () => now, 'stream'), () => now);
  relay = new RelayPush(store, { configured: () => true, send }, () => now, streams);
});
afterEach(async () => {
  await relay.close();
  await rm(folder, { recursive: true, force: true });
});

it('limits connections per account, replaces an active connection and drops slow readers', async () => {
  const keys: string[] = [];
  for (let i = 0; i < 5; i++) keys.push(await issue('phone-' + i));
  const open = keys.slice(0, 4).map(key => listen(key));
  expect(() => listen(keys[4]!)).toThrow('limit reached');
  const replacement = listen(keys[0]!);
  expect(open[0]!.destroy).toHaveBeenCalledOnce();
  expect(replacement.destroy).not.toHaveBeenCalled();
  const other = listen(await issue('phone-0', 'other'));
  expect(other.write).toHaveBeenCalledWith(': connected\n\n');
  const slow = listen(keys[1]!, '', false, true);
  expect(slow.destroy).toHaveBeenCalledOnce();
  const next = listen(keys[4]!);
  await streams.remove('account');
  expect(next.destroy).toHaveBeenCalledOnce();
  expect(other.destroy).not.toHaveBeenCalled();
});

it('shares the 30/minute budget, buffers only sixteen generic events for five minutes, and clears replay on a live connection', async () => {
  const header = await issue();
  const notify = (i: number) => relay.notify('account', 'pc', {
    deepLink: '/sessions/t' + i + '?deviceId=pc', category: 'session-done', title: 'sensitive',
  }, offline);
  for (let i = 0; i < 35; i++) notify(i);
  const replies = listen(header);
  const events = replies.write.mock.calls.map(([frame]) => frame).filter(frame => frame.includes('event: notification'));
  expect(events).toHaveLength(16);
  expect(events[0]).toContain('"sessionId":"t14"');
  expect(events[15]).toContain('"sessionId":"t29"');
  expect(events.join('')).not.toContain('sensitive');
  now += 5 * 60000;
  await relay.sweep();
  expect(listen(header).write).toHaveBeenCalledOnce();
  notify(36);
  expect(listen(header, '', true).write).toHaveBeenCalledOnce();
  expect(listen(header).write).toHaveBeenCalledOnce();
});

it('delivers through one transport and preserves deduplication across a transport change', async () => {
  const header = await issue();
  const connection = listen(header);
  await store.upsert('account', 'phone', { platform: 'android', token: 'test-token', locale: 'en' }, current);
  const payload = { deepLink: '/sessions/t?deviceId=pc', category: 'session-error' };
  relay.notify('account', 'pc', payload, offline);
  expect(connection.write).toHaveBeenCalledTimes(2);
  expect(send).not.toHaveBeenCalled();
  await streams.revoke(header);
  relay.notify('account', 'pc', payload, offline);
  expect(send).not.toHaveBeenCalled();
  now += 30000;
  relay.notify('account', 'pc', payload, offline);
  expect(send).toHaveBeenCalledOnce();
});

it('validates scope and device identity again during issuance and rate limits excessive rotation', async () => {
  await expect(streams.issue('account', 'phone', 'bad', 'en', current)).rejects.toThrow('invalid notification scope');
  await expect(streams.issue('account', 'phone', scope, 'en', () => false)).rejects.toThrow();
  expect(streams.targets('account')).toHaveLength(0);
  for (let i = 0; i < 5; i++) await issue();
  await expect(issue()).rejects.toThrow('limit reached');
  now += 60000;
  const header = await issue();
  expect(listen(header).write).toHaveBeenCalledOnce();
});
