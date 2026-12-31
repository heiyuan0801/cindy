import { randomBytes, randomUUID } from 'node:crypto';
import { afterEach, expect, it, vi } from 'vitest';
import { createRelaySigningKey, issueRelayDeviceCert, OPENMO_RELAY_ORIGIN } from '@cindy/device-link';
import { nodeRelayAuthCrypto as crypto } from '@cindy/device-link/node-relay-crypto';
import { getMobileAuthOwner, setMobileAuthOwner } from '@/auth/authOwnerGeneration';
import { connectOfficialRelay } from '@/device-link/openmoOfficialRelay';
import { clearSelfHostedRelay, saveSelfHostedRelay } from '@/device-link/selfHostedRelay';
import { getActiveSelfHostedRelay, selfHostedRelayAuthorizationFor } from '@/device-link/selfHostedRelayRouting';
import { deviceLinkWsUrl } from '@/config/env';

const saved = vi.hoisted(() => new Map<string, string>());
vi.mock('react-native', () => ({ AppState: { addEventListener: () => ({ remove() {} }) } }));
vi.mock('expo-constants', () => ({ default: { expoConfig: { extra: {
  openmo: { origin:'https://openmo.dev', relay:'https://relay.openmo.dev' },
} } } }));
vi.mock('expo-crypto', () => ({ getRandomBytes: (n: number) => new Uint8Array(randomBytes(n)) }));
vi.mock('@react-native-async-storage/async-storage', () => ({default: {
  getItem: async (key: string) => saved.get(key) ?? null,
  setItem: async (key: string, value:string) => { saved.set(key, value); },
  removeItem: async (key: string) => { saved.delete(key); },
}}));
vi.mock('@/auth/secureStorage', () => ({
  getSecureItem: async (key: string) => saved.get(key) ?? null,
  setSecureItem: async (key: string, value:string) => { saved.set(key, value); },
  deleteSecureItem: async (key: string) => { saved.delete(key); },
}));

const custom = 'https://custom.example.org';
const accountId = '42';
const deviceId = 'phone';
const access = async () => 'site-only';
const key = createRelaySigningKey(crypto);
const previous = createRelaySigningKey(crypto);
const relayId = randomUUID();

function network() {
  let publicKey = '';
  const request = vi.fn<typeof fetch>(async (url, opts) => {
    if (opts?.method === 'DELETE') return Response.json({});
    if (String(url) === 'https://openmo.dev/api/v1/relay/ticket') {
      publicKey = JSON.parse(String(opts?.body)).public_key;
      return Response.json({account_id: accountId, ticket: 'omrt_' + 'A'.repeat(43), audience: OPENMO_RELAY_ORIGIN});
    }
    const certificate = issueRelayDeviceCert(crypto, key.seed, {
      deviceId, relayId, publicKey, role:'member', issuedAt: Date.now(),
    });
    return Response.json({accountId, relayId, ownerPublicKey:key.publicKey, credential:'Z'.repeat(43), expiresIn:300, certificate});
  });
  vi.stubGlobal('fetch', request);
  return request;
}

afterEach(() => {
  setMobileAuthOwner(null);
  vi.unstubAllGlobals();
  vi.useRealTimers();
  saved.clear();
});

it('joins the official account, preserves a confirmed custom choice across restart, and re-enrolls on return', async () => {
  vi.useFakeTimers();
  const request = network();
  setMobileAuthOwner(accountId);
  let stop = connectOfficialRelay(accountId, deviceId, access);
  try {
    await vi.advanceTimersByTimeAsync(5);
    expect(getActiveSelfHostedRelay()).toMatchObject({ official:true, baseUrl:OPENMO_RELAY_ORIGIN, signing:{deviceId} });
    expect(saved.size).toBe(0);
    await saveSelfHostedRelay({owner:getMobileAuthOwner(), baseUrl:custom, deviceId, name:'Custom', relayId:randomUUID(),
      ownerPublicKey:key.publicKey, credential:'custom-device', seed:previous.seed});
    await vi.advanceTimersByTimeAsync(10);
    expect(deviceLinkWsUrl()).toBe('wss://custom.example.org/api/device-link/ws');
    expect(selfHostedRelayAuthorizationFor(OPENMO_RELAY_ORIGIN)).toEqual({kind:'blocked'});
    expect(selfHostedRelayAuthorizationFor(custom)).toEqual({kind:'relay',credential:'custom-device'});
    stop();
    setMobileAuthOwner(null);
    setMobileAuthOwner(accountId);
    stop = connectOfficialRelay(accountId, deviceId, access);
    const before = request.mock.calls.length;
    await vi.advanceTimersByTimeAsync(300000);
    expect(getActiveSelfHostedRelay()?.baseUrl).toBe(custom);
    expect(request.mock.calls.length).toBe(before);
    await clearSelfHostedRelay();
    await vi.advanceTimersByTimeAsync(10);
    expect(deviceLinkWsUrl()).toBe('wss://relay.openmo.dev/api/device-link/ws');
    expect(getActiveSelfHostedRelay()?.official).toBe(true);
    for (const [url, opts] of request.mock.calls) {
      const auth = new Headers(opts?.headers).get('authorization');
      if (String(url).startsWith(custom)) expect(auth).toBe('CindyRelay custom-device');
      if (auth === 'Bearer site-only') expect(url).toBe('https://openmo.dev/api/v1/relay/ticket');
    }
    setMobileAuthOwner(null);
    expect(getActiveSelfHostedRelay()).toBeNull();
  } finally { stop(); }
});
