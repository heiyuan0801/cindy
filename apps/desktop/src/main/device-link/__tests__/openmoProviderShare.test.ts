import { beforeEach, describe, expect, it, vi } from 'vitest';
import { OPENMO_RELAY_ORIGIN, parseProviderShareLink } from '@cindy/device-link';
import { acceptOpenMoRelayResult } from '../openmoRelayIdentity.js';
import { openMoShareRequest, openMoShareSession, OPENMO_SHARE_WS } from '../openmoProviderShare.js';
import { providerShareApi, providerShareLinkFor, providerShareOwnerKey, sha256Hex } from '../providerShareApi.js';

const ports = vi.hoisted(() => ({
  fetch: vi.fn(),
  device: 'desktop-1',
  base: 'https://relay.openmo.dev',
  scope: 'local:1:openmo:42',
  boundary: false,
  encryptedOnly: false,
}));

vi.mock('@cindy/maker-shared/brand-identity', async original => ({
  ...await original<typeof import('@cindy/maker-shared/brand-identity')>(), IS_OPENMO_DESKTOP: true,
}));
vi.mock('../../authManager.js', () => ({
  getDeviceId: () => ports.device,
  getAuthState: () => ({ isAuthenticated: false }),
}));
vi.mock('../../appSessionState.js', () => ({
  activeOwnerScopeKey: () => 'local:1',
  isAppSessionBoundaryPending: () => ports.boundary,
  getActiveAppSession: () => ({ mode: 'local', dataOwnerId: '1' }),
}));
vi.mock('../../clientEndpointsService.js', () => ({ getClientEndpoint: (key: string) => {
  if (key !== 'deviceLinkApiBaseUrl') throw new Error('unexpected upstream endpoint');
  return OPENMO_RELAY_ORIGIN;
} }));
vi.mock('../../serverApiClient.desktop.js', () => ({ serverApiFetch: ports.fetch }));
vi.mock('../../logger.js', () => ({ createLogger: () => ({ warn: vi.fn(), error: vi.fn(), info: vi.fn() }) }));
vi.mock('../selfHostedRelayRouting.js', () => ({
  activeSelfHostedRelay: () => ({
    baseUrl: ports.base, deviceId: 'desktop-1', scopeKey: ports.scope,
    credential: 'fixture-lease', relayId: 'fixture',
  }),
}));
vi.mock('../agentNetRuntime.js', () => ({
  agentNetAllowsLegacy: () => !ports.encryptedOnly,
  agentNetSelectionKey: () => 'selection',
  isAgentNetActive: () => false,
}));
vi.mock('../agentNetSharing.js', () => ({ selectedAgentNetSharingRoute: () => null }));
vi.mock('../agentNetLinkedShares.js', () => ({}));

function signIn(id: string) {
  acceptOpenMoRelayResult({ status: 'connected', profile: { id } } as Parameters<typeof acceptOpenMoRelayResult>[0]);
}

describe('OpenMo provider sharing', () => {
  beforeEach(() => {
    ports.fetch.mockReset();
    ports.base = OPENMO_RELAY_ORIGIN;
    ports.device = 'desktop-1';
    ports.boundary = ports.encryptedOnly = false;
    signIn('42');
  });

  it('uses only the active OpenMo relay lease without an upstream login for invites and directory reads', async () => {
    const invitation = 'q'.repeat(43);
    const result = { invitation, shareId: 'sample', linkId: sha256Hex(invitation), expiresAt: '2027-01-01T12:00:00Z' };
    ports.fetch.mockResolvedValueOnce({ card: 'test-card' }).mockResolvedValueOnce(result)
      .mockResolvedValueOnce({ shares: [] }).mockResolvedValueOnce({ shares: [] });
    const link = await providerShareApi.createLink({ providerId: 'channel', providerLabel: 'API', deviceName: 'OpenMo' });
    expect(providerShareLinkFor(link.invitation)).toBe(OPENMO_RELAY_ORIGIN + '/provider-share/join#' + invitation);
    expect(parseProviderShareLink(providerShareLinkFor(link.invitation))?.server).toBe(OPENMO_RELAY_ORIGIN);
    expect(OPENMO_SHARE_WS).toBe('wss://relay.openmo.dev/api/device-link/provider-shares/ws');
    expect(await providerShareApi.listOwned()).toHaveLength(0);
    expect(await providerShareApi.listReceived()).toHaveLength(0);
    const prefix = '/api/device-link/provider-shares';
    expect(ports.fetch.mock.calls.map(call => call[0])).toEqual([prefix + '/identity', prefix + '/links', prefix, prefix + '/received']);
    expect(ports.fetch.mock.calls[0][1].body).toEqual({ purpose: 'share-link', nonce: sha256Hex('desktop-1:channel') });
    expect(ports.fetch.mock.calls[1][1].body.identityCard).toBe('test-card');
    for (const [, options] of ports.fetch.mock.calls) {
      expect(options.baseUrl()).toBe(OPENMO_RELAY_ORIGIN);
      expect(options).toMatchObject({ authorization: 'CindyRelay fixture-lease', skipAutoRefresh: true,
        skipSessionInvalidation: true, redirect: 'error', cache: 'no-store', redactErrorDetails: true });
    }
  });

  it('does not reuse a stale session, credentials from another device or a custom relay', async () => {
    const key = providerShareOwnerKey();
    ports.fetch.mockImplementationOnce(async () => { signIn('43'); return { shares: [] }; });
    await expect(openMoShareRequest('/api/device-link/provider-shares', { method: 'GET', isCurrent: () => true }, [])).rejects.toThrow();
    expect(providerShareOwnerKey()).not.toEqual(key);
    expect(openMoShareSession()).toBeNull();
    signIn('42');
    ports.base = 'https://custom.example';
    expect(openMoShareSession()).toBeNull();
    ports.base = OPENMO_RELAY_ORIGIN;
    ports.device = 'desktop-2';
    expect(openMoShareSession()).toBeNull();
    ports.device = 'desktop-1';
    ports.boundary = true;
    expect(openMoShareSession()).toBeNull();
    expect(ports.fetch).toHaveBeenCalledTimes(1);
  });

  it('never opens a legacy sharing connection when encrypted-only mode excludes it', async () => {
    ports.encryptedOnly = true;
    await expect(providerShareApi.listReceived()).rejects.toThrow();
    await expect(providerShareApi.createLink({ providerId: 'channel', providerLabel: 'API', deviceName: 'OpenMo' })).rejects.toThrow();
    expect(ports.fetch).not.toHaveBeenCalled();
  });
});
