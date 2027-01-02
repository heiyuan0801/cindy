import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OPENMO_CRASH_ENDPOINT, OpenMoCrashReporter, type CrashSignal } from '../openmoCrash.js';

const user = 'acct-' + 'a'.repeat(32);
const id = '12345678-0000-4000-b000-123456789abc';
const event = (): CrashSignal => ({ time: Date.now(), reason: 'js_uncaught', detail: 'TypeError', line: 15 });
const start = Date.UTC(2027, 0, 2, 7);

function setup() {
  const storage = new Map<string, string>();
  const send = vi.fn(async (_url: string, _body: string, _signal: AbortSignal): Promise<{status: number; retryAfter?: string}> => ({ status: 204 }));
  const online = vi.fn(() => true);
  const collect = vi.fn(async (): Promise<CrashSignal[]> => []);
  const getItem = vi.fn((key: string) => storage.get(key));
  const create = () => new OpenMoCrashReporter({
    now: Date.now, platform: 'android', version: '0.2.9', arch: 'arm64', osMajor: 15,
    uuid: () => id, collect, post: send, online, storage: {
      getItem, setItem(k, value) { storage.set(k, value); }, removeItem(k) { storage.delete(k); },
    },
  });
  return { storage, send, create, collect, getItem, online, reporter: create() };
}

describe('OpenMo crash reports', () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(start); });
  afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); });

  it('requires an explicit device choice and skips old crashes and unresolved sessions', async () => {
    const { reporter, send, collect } = setup();
    await reporter.attach(undefined);
    expect(reporter.record(event())).toBe(false);
    await reporter.attach(user);
    expect(reporter.state()).toEqual({ ready: true, enabled: false });
    expect(collect).not.toHaveBeenCalled();
    await reporter.enable(true);
    expect(reporter.record({ ...event(), time: start - 10 })).toBe(false);
    await vi.advanceTimersByTimeAsync(20000);
    expect(send).not.toHaveBeenCalled();
  });

  it('projects a strict subset, ignores malformed inputs and never sends scopes or messages', async () => {
    const { reporter, storage, send } = setup();
    await reporter.attach(user);
    await reporter.enable(true);
    await vi.advanceTimersByTimeAsync(1);
    expect(reporter.record({ ...event(), reason: 'other' as CrashSignal['reason'] })).toBe(false);
    expect(reporter.record({ ...event(), version: '/private' })).toBe(false);
    const source = { ...event(), detail: 'secret user input', column: -4, stack: '/private/token', route: 'secret' };
    expect(reporter.record(source)).toBe(true);
    expect(reporter.record(source)).toBe(false);
    await vi.advanceTimersByTimeAsync(600);
    expect(send).toHaveBeenCalledTimes(1);
    const [url, body] = send.mock.calls[0]!;
    expect(url).toBe(OPENMO_CRASH_ENDPOINT);
    expect(JSON.parse(body)).toEqual({ id, platform: 'android', version: '0.2.9', hour: Math.floor(start / 3600000),
      osMajor: 15, arch: 'arm64', reason: 'js_uncaught', detail: 'unknown', line: 15, column: 0 });
    expect([...storage.values()].join()).not.toMatch(/secret|private|token/);
  });

  it('reports the numeric version of known preview builds without accepting arbitrary version suffixes', async () => {
    const { reporter, send } = setup();
    await reporter.attach(user);
    await reporter.enable(true);
    await vi.advanceTimersByTimeAsync(1);
    expect(reporter.record({ ...event(), version: '0.2.14-private' })).toBe(false);
    expect(reporter.record({ ...event(), version: '0.2.14-beta.1' })).toBe(true);
    await vi.advanceTimersByTimeAsync(600);
    expect(JSON.parse(send.mock.calls[0]![1]).version).toBe('0.2.14');
  });

  it('restores only unsent reports after restart, retries with the same ID and ignores redelivery', async () => {
    const { reporter, online, create, collect, send } = setup();
    online.mockReturnValue(false);
    await reporter.attach(user);
    await reporter.enable(true);
    await vi.advanceTimersByTimeAsync(10);
    const signal = event();
    reporter.record(signal);
    await vi.advanceTimersByTimeAsync(20000);
    await reporter.attach(undefined);
    expect(send).not.toHaveBeenCalled();
    collect.mockResolvedValue([signal]);
    online.mockReturnValue(true);
    send.mockRejectedValueOnce(new Error('network'));
    const restored = create();
    await restored.attach(user);
    await vi.advanceTimersByTimeAsync(14999);
    expect(send).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(2);
    expect(send).toHaveBeenCalledTimes(2);
    expect(send.mock.calls[0]![1]).toBe(send.mock.calls[1]![1]);
    await restored.resume();
    await vi.advanceTimersByTimeAsync(1500);
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('respects server backoff even after reconnect', async () => {
    const { reporter, send } = setup();
    send.mockResolvedValueOnce({ status: 429, retryAfter: '45' });
    await reporter.attach(user);
    await reporter.enable(true);
    await vi.advanceTimersByTimeAsync(10);
    reporter.record(event());
    await vi.advanceTimersByTimeAsync(900);
    await reporter.resume();
    await vi.advanceTimersByTimeAsync(44000);
    expect(send).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1000);
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('cancels in-flight work and clears the queue on revocation', async () => {
    const { reporter, send, storage } = setup();
    send.mockImplementationOnce((_url, _body, signal) => new Promise((_resolve, reject) => {
      signal.addEventListener('abort', () => reject(new Error('cancel')));
    }));
    await reporter.attach(user);
    await reporter.enable(true);
    await vi.advanceTimersByTimeAsync(10);
    reporter.record(event());
    await vi.advanceTimersByTimeAsync(500);
    await reporter.enable(false);
    expect(send.mock.calls[0]![2].aborted).toBe(true);
    expect(storage.size).toBe(0);
    await vi.advanceTimersByTimeAsync(300000);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it.each([null, 'acct-' + 'b'.repeat(32)])('clears the old choice on sign-out or account switch %s', async next => {
    const { reporter, storage, send } = setup();
    await reporter.attach(user);
    await reporter.enable(true);
    await vi.advanceTimersByTimeAsync(10);
    reporter.record(event());
    await reporter.attach(undefined);
    expect(storage.size).toBe(1);
    await reporter.attach(next);
    expect(storage.size).toBe(0);
    await vi.advanceTimersByTimeAsync(900);
    expect(send).not.toHaveBeenCalled();
  });

  it.each(['{', '', '{}', JSON.stringify({ scope: user, since: start + 60000, seen: [], pending: [] })])(
    'recovers a malformed or future receipt with consent off: %s', async raw => {
      const { storage, reporter, send, collect } = setup();
      storage.set('openmo.crash-consent.v1', raw);
      await reporter.attach(user);
      expect(reporter.state()).toEqual({ ready: true, enabled: false });
      expect(storage.size).toBe(0);
      expect(send).not.toHaveBeenCalled();
      expect(collect).not.toHaveBeenCalled();
      await reporter.enable(true);
      expect(reporter.state().enabled).toBe(true);
    },
  );

  it('does not reuse consent when switching away and back before queued storage writes finish', async () => {
    const { reporter, storage, send } = setup();
    await reporter.attach(user);
    await reporter.enable(true);
    await vi.advanceTimersByTimeAsync(10);
    reporter.record(event());
    await Promise.all([reporter.attach(null), reporter.attach(user)]);
    await vi.advanceTimersByTimeAsync(1000);
    expect(reporter.state()).toEqual({ ready: true, enabled: false });
    expect(storage.size).toBe(0);
    expect(send).not.toHaveBeenCalled();
  });

  it.each(['remove', 'malformed', 'replacement'])('recovers a writable disabled switch after %s during flush', async action => {
    const { reporter, storage, send } = setup();
    await reporter.attach(user);
    await reporter.enable(true);
    await vi.advanceTimersByTimeAsync(10);
    reporter.record(event());
    await vi.advanceTimersByTimeAsync(50);
    storage.clear();
    if (action === 'malformed') storage.set('openmo.crash-consent.v1', '{');
    if (action === 'replacement') storage.set('openmo.crash-consent.v1', JSON.stringify({
      scope: 'acct-' + 'b'.repeat(32), since: start, seen: [], pending: [],
    }));
    await vi.advanceTimersByTimeAsync(2000);
    expect(send).not.toHaveBeenCalled();
    expect(reporter.state()).toEqual({ ready: true, enabled: false });
    expect(storage.size).toBe(action === 'replacement' ? 1 : 0);
    await reporter.enable(true);
    expect(reporter.state().enabled).toBe(true);
  });

  it('requires fresh consent if the clock moves behind the active grant', async () => {
    const { reporter, storage, send } = setup();
    await reporter.attach(user);
    await reporter.enable(true);
    await vi.advanceTimersByTimeAsync(10);
    reporter.record(event());
    vi.setSystemTime(start - 3600000);
    await reporter.resume();
    expect(reporter.state()).toEqual({ ready: true, enabled: false });
    expect(storage.size).toBe(0);
    expect(send).not.toHaveBeenCalled();
  });

  it('preserves unreadable settings without posting anything', async () => {
    const { reporter, storage, send, getItem } = setup();
    await reporter.attach(user);
    await reporter.enable(true);
    getItem.mockImplementation(() => { throw new Error('disk'); });
    await reporter.attach(undefined);
    await reporter.attach(user);
    expect(reporter.state().enabled).toBe(false);
    expect(storage.size).toBe(1);
    expect(send).not.toHaveBeenCalled();
  });
});
