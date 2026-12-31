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
  const session = new OpenMoRelaySession({ crypto, fetch: request, changed });
  return { changed, session, request, grant, changeCert: () => { certId = 'other'; } };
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

it('retries a failed renewal with backoff and expires a stale route', async () => {
  const { session, request, changed } = harness();
  session.select(auth);
  await vi.advanceTimersByTimeAsync(1);
  request.mockRejectedValue(new Error('offline'));
  await vi.advanceTimersByTimeAsync(299000);
  expect(changed).toHaveBeenCalledOnce();
  await vi.advanceTimersByTimeAsync(1000);
  expect(changed).toHaveBeenLastCalledWith(null);
  expect(request.mock.calls.length).toBeLessThan(12);
  session.select(null);
});
