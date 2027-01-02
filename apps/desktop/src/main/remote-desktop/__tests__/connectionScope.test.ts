import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { sharedTaskGuestPeer } from '@cindy/device-link';
import { ServerApiError } from '../../serverApiClient.js';
import { deviceLinkApiFetch } from '../../device-link/deviceLinkApi.desktop.js';
import { setSelfHostedRelaySource, type ActiveSelfHostedRelay } from '../../device-link/selfHostedRelayRouting.js';
import { openMoDesktopSession } from '../connectionScope.js';
import { invalidateDesktopIce, loadDesktopIceServers, loadDesktopVideoIceConfig } from '../iceConfig.js';

const state = vi.hoisted(() => ({ account: '42' as string | null, generation: 1, switching: false }));
vi.mock('../../appSessionState.js', () => ({
  activeOwnerScopeKey: () => 'local:1:' + state.generation,
  peekCommittedAppSession: () => ({ mode: 'local', dataOwnerId: '1', generation: state.generation }),
  isAppSessionBoundaryPending: () => state.switching,
}));
vi.mock('../../device-link/openmoRelayIdentity.js', () => ({
  relayAccountId: () => state.account,
  relayScope: (owner: string) => owner + ':openmo:' + state.account,
}));
vi.mock('../../device-link/deviceLinkApi.desktop.js', () => ({ deviceLinkApiFetch: vi.fn() }));
vi.mock('../../log-upload/diagnosticSink', () => ({ recordTurnDiagnostic: vi.fn() }));

const api = vi.mocked(deviceLinkApiFetch);
let route: ActiveSelfHostedRelay;
const configured = () => ({
  iceServers: [{ urls: ['turns:turn.example.org:5349?transport=tcp'], username: 'test', credential: 'fixture-token' }],
  expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
});
const unavailable = () => new ServerApiError('NOT_FOUND', 404, 'no ICE configuration');

beforeEach(() => {
  state.account = '42';
  state.generation = 1;
  state.switching = false;
  route = {
    baseUrl: 'https://relay.openmo.dev', relayId: 'one', deviceId: 'desktop',
    scopeKey: 'local:1:1:openmo:42', name: 'OpenMo', role: 'member', credential: 'fixture',
    signingSeed: 'private-seed', ownerPublicKey: 'owner',
  };
  setSelfHostedRelaySource(() => route);
  api.mockReset();
});

afterEach(() => {
  invalidateDesktopIce();
  setSelfHostedRelaySource(null);
  vi.useRealTimers();
});

it('requires a matching signed-in OpenMo scope and excludes guest peers without returning a credential', () => {
  const session = openMoDesktopSession('phone');
  expect(session).toBeTruthy();
  expect(session).not.toContain(route.credential);
  expect(session).not.toContain(route.signingSeed);
  expect(openMoDesktopSession(sharedTaskGuestPeer('task', 'member', 'guest'))).toBeNull();
  state.switching = true;
  expect(openMoDesktopSession('phone')).toBeNull();
  state.switching = false;
  state.account = '43';
  expect(openMoDesktopSession('phone')).toBeNull();
  route.scopeKey = 'local:1:1:openmo:43';
  expect(openMoDesktopSession('phone')).not.toBe(session);
  state.account = null;
  expect(openMoDesktopSession('phone')).toBeNull();
});

it.each(['account', 'profile', 'relay', 'device', 'url', 'expiry', 'rollback'] as const)(
  'shares a 404 with immediate retries but reloads after a change of %s', async (boundary) => {
    vi.useFakeTimers();
    api.mockRejectedValueOnce(unavailable()).mockResolvedValueOnce(configured());
    await expect(loadDesktopVideoIceConfig('phone')).resolves.toEqual({ kind: 'stun' });
    const diagnostic = vi.fn();
    await expect(loadDesktopVideoIceConfig('phone', diagnostic)).resolves.toEqual({ kind: 'stun' });
    expect(diagnostic).toHaveBeenCalledWith(expect.objectContaining({ outcome: 'empty', status: 404 }));
    expect((await loadDesktopIceServers()).every((server) => !server.credential)).toBe(true);
    expect(api).toHaveBeenCalledTimes(1);
    if (boundary === 'account') state.account = '43';
    if (boundary === 'profile') state.generation++;
    if (boundary === 'relay') route.relayId = 'two';
    if (boundary === 'device') route.deviceId = 'another';
    if (boundary === 'url') route.baseUrl = 'https://relay.example.org';
    if (boundary === 'expiry') vi.setSystemTime(Date.now() + 600000);
    if (boundary === 'rollback') vi.setSystemTime(Date.now() - 1);
    await expect(loadDesktopVideoIceConfig('phone')).resolves.toMatchObject({ kind: 'flat' });
    expect(api).toHaveBeenCalledTimes(2);
  },
);

it.each(['late-404', 'late-success', 'credential', 'logout', 'account-roundtrip'] as const)(
  'drops stale %s responses, including diagnostics, before the new request', async (mode) => {
    const pending = Promise.withResolvers<unknown>();
    const issued = Promise.withResolvers<void>();
    const diagnostic = vi.fn();
    api.mockImplementationOnce(() => { issued.resolve(); return pending.promise; });
    const load = loadDesktopVideoIceConfig('phone', diagnostic);
    await issued.promise;
    const [path, options] = api.mock.calls[0]!;
    expect(path).toBe('/api/device-link/ice-servers?peerDeviceId=phone');
    expect(options).toMatchObject({ cache: 'no-store', redirect: 'error', redactErrorDetails: true });
    if (mode === 'credential') route.credential = 'replacement';
    else if (mode === 'logout') state.account = null;
    else if (mode === 'account-roundtrip') {
      invalidateDesktopIce();
      expect(options?.signal?.aborted).toBe(true);
    } else route.relayId = 'new';
    if (mode === 'late-404') pending.reject(unavailable());
    else pending.resolve(configured());
    await expect(load).rejects.toThrow('DEVICE_LINK_SCOPE_CHANGED');
    expect(diagnostic).not.toHaveBeenCalled();
    state.account = '42';
    api.mockResolvedValueOnce(configured());
    await expect(loadDesktopVideoIceConfig('phone')).resolves.toMatchObject({ kind: 'flat' });
    expect(api).toHaveBeenCalledTimes(2);
  },
);

it('rejects stale ICE for data transport and prevents requests while switching', async () => {
  const pending = Promise.withResolvers<unknown>();
  const issued = Promise.withResolvers<void>();
  api.mockImplementationOnce(() => { issued.resolve(); return pending.promise; });
  const request = loadDesktopIceServers();
  await issued.promise;
  state.switching = true;
  pending.resolve(configured());
  await expect(request).rejects.toThrow('DEVICE_LINK_SCOPE_CHANGED');
  await expect(loadDesktopVideoIceConfig('phone')).rejects.toThrow('DEVICE_LINK_SCOPE_CHANGED');
  expect(api).toHaveBeenCalledOnce();
});
