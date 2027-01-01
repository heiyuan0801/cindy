import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { OPENMO_RELAY_ORIGIN, OpenMoRelaySession, type OpenMoRelayLease } from '../openmoRelay';
import { createRelaySigningKey, issueRelayDeviceCert } from '../selfHostedRelayAuth';
import { nodeRelayAuthCrypto as crypto } from '../nodeRelayCrypto';

const accountId = '42', deviceId = 'station';
const auth = { accountId, deviceId, access: async () => 'website-session' };
const ticket = 'omrt_' + 'T'.repeat(43);
const base = 'https://relay.openmo.dev';
const relayId = randomUUID();
const key = createRelaySigningKey(crypto);
const credential = 'C'.repeat(43);

function harness() {
  const changed = vi.fn<(lease: OpenMoRelayLease | null) => void>();
  const grant = { account_id: accountId, ticket, audience: base };
  let certId = deviceId;
  let publicKey = '';
  const request = vi.fn<typeof fetch>(async (url, options) => {
    if (options?.method === 'DELETE') return Response.json({ deleted: true });
    if (url === 'https://openmo.dev/api/v1/relay/ticket') {
      publicKey = JSON.parse(String(options?.body)).public_key;
      return Response.json(grant);
    }
    const certificate = issueRelayDeviceCert(crypto, key.seed, {
      relayId, deviceId: certId, role: 'member', publicKey, issuedAt: Date.now(),
    });
    return Response.json({ relayId, ownerPublicKey: key.publicKey, credential, accountId, expiresIn: 300, certificate });
  });
  const onUnavailable = vi.fn();
  const session = new OpenMoRelaySession({ crypto, fetch: request, changed, onUnavailable });
  return { changed, session, request, grant, onUnavailable, changeCert: () => { certId = 'other'; } };
}

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

it('uses the website token only on the website and renews without dropping a live peer', async () => {
  const { session, request, changed } = harness();
  expect(OPENMO_RELAY_ORIGIN).toBe(base);
  session.select(auth);
  session.select(auth);
  await vi.advanceTimersByTimeAsync(1);
  expect(request).toHaveBeenCalledTimes(2);
  expect(request.mock.calls.map(([url, opts]) => [url, new Headers(opts?.headers).get('authorization'), opts?.redirect])).toEqual([
    ['https://openmo.dev/api/v1/relay/ticket', 'Bearer website-session', 'error'],
    [base + '/api/device-link/openmo/enroll', 'Bearer ' + ticket, 'error'],
  ]);
  const first = changed.mock.calls[0]![0]!;
  expect(first).toMatchObject({ deviceId, accountId, relayId, credential });
  expect(JSON.stringify(request.mock.calls)).not.toContain(first.seed);
  await vi.advanceTimersByTimeAsync(180000);
  expect(request.mock.calls[3]?.[1]?.body).toBe(JSON.stringify({ previous: credential }));
  expect(changed).toHaveBeenCalledOnce();
  session.select(null);
  expect(changed).toHaveBeenLastCalledWith(null);
  expect(request.mock.calls[4]?.[0]).toBe(base + '/api/device-link/devices/station');
  await vi.advanceTimersByTimeAsync(600000);
  expect(request).toHaveBeenCalledTimes(5);
});

it('discards stale grants and certificates and never installs a route after logout', async () => {
  for (const issue of ['account', 'url', 'certificate', 'logout']) {
    const { session, changed, grant, request, changeCert } = harness();
    if (issue === 'account') grant.account_id = '43';
    if (issue === 'url') grant.audience = 'https://other.example.org';
    if (issue === 'certificate') changeCert();
    session.select(auth);
    if (issue === 'logout') session.select(null);
    await vi.advanceTimersByTimeAsync(1);
    expect(changed).not.toHaveBeenCalled();
    expect(request).toHaveBeenCalledTimes(issue === 'logout' ? 0 : issue === 'certificate' ? 2 : 1);
    session.select(null);
  }
});

it('keeps the renewal scheduled if the timer fires before the wall-clock deadline', async () => {
  const { session, request, changed } = harness();
  session.select(auth);
  await vi.advanceTimersByTimeAsync(1);
  vi.setSystemTime(Date.now() - 8);
  await vi.advanceTimersByTimeAsync(180000);
  expect(request).toHaveBeenCalledTimes(2);
  session.resume();
  session.select(auth);
  await vi.advanceTimersByTimeAsync(10);
  expect(request).toHaveBeenCalledTimes(4);
  await vi.advanceTimersByTimeAsync(180000);
  expect(request).toHaveBeenCalledTimes(6);
  expect(changed).toHaveBeenCalledOnce();
  session.select(null);
});

it('cancels the re-armed timer on sign-out', async () => {
  const { session, request, changed } = harness();
  session.select(auth);
  await vi.advanceTimersByTimeAsync(1);
  vi.setSystemTime(Date.now() - 10);
  await vi.advanceTimersByTimeAsync(180000);
  session.select(null);
  await vi.advanceTimersByTimeAsync(600000);
  expect(request).toHaveBeenCalledTimes(3);
  expect(request.mock.calls[2]?.[1]?.method).toBe('DELETE');
  expect(changed).toHaveBeenLastCalledWith(null);
});

it('retries a failed renewal with backoff and expires a stale route', async () => {
  const { session, request, changed, onUnavailable } = harness();
  session.select(auth);
  await vi.advanceTimersByTimeAsync(1);
  const online = request.getMockImplementation()!;
  request.mockRejectedValue(new Error('offline'));
  await vi.advanceTimersByTimeAsync(299000);
  expect(changed).toHaveBeenCalledOnce();
  await vi.advanceTimersByTimeAsync(1000);
  expect(changed).toHaveBeenLastCalledWith(null);
  expect(request.mock.calls.length).toBeLessThan(12);
  expect(onUnavailable.mock.calls).toEqual([['ticket']]);
  request.mockImplementation(online);
  await vi.advanceTimersByTimeAsync(60000);
  expect(changed).toHaveBeenCalledTimes(3);
  expect(changed).toHaveBeenLastCalledWith(expect.objectContaining({ accountId, deviceId }));
  expect(request.mock.calls.at(-1)?.[1]?.body).toBe('{}');
  session.select(null);
});
