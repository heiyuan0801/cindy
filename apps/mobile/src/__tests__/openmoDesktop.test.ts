import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { sharedTaskHostPeer, providerShareHostPeer, deviceShareHostPeer } from '@cindy/device-link';
import { setMobileAuthOwner } from '@/auth/authOwnerGeneration';
import { setActiveSelfHostedRelay } from '@/device-link/selfHostedRelayRouting';
import { captureDesktopScope, openMoDesktopAllowed } from '@/remote-desktop/openMoDesktop';

const settings = vi.hoisted(() => ({ remoteDesktop: true, relay: 'https://relay.openmo.dev' }));
vi.mock('@/config/openmo', () => ({
  openMo: settings, allowedRelay: (base: string) => base === settings.relay || base === 'https://custom.example',
}));
vi.mock('@/config/env', () => ({ setDeviceLinkApiBaseOverride: vi.fn() }));
vi.mock('@/session/mobileColdStartCache', () => ({ coldStartRelayKey: vi.fn(), setColdStartRelayRoute: vi.fn() }));
const route = {
  official: true, relayId: 'relay', baseUrl: settings.relay, name: 'official', credential: 'fixture',
  signing: { deviceId: 'phone', seed: 'fixture', ownerPublicKey: 'fixture' },
} as const;

beforeEach(() => {
  settings.remoteDesktop = true;
  setMobileAuthOwner('42');
  setActiveSelfHostedRelay(route);
});
afterEach(() => {
  setMobileAuthOwner(null);
  setActiveSelfHostedRelay(null);
});

it('requires an enabled viewer and a signed device route with a current owner', () => {
  expect(openMoDesktopAllowed('computer')).toBe(true);
  settings.remoteDesktop = false;
  expect(openMoDesktopAllowed('computer')).toBe(false);
  settings.remoteDesktop = true;
  for (const blocked of [null, { ...route, credential: null }, { ...route, signing: null },
    { ...route, shared: { ownerName: null } }, { ...route, agentNetOnly: true }]) {
    setActiveSelfHostedRelay(blocked);
    expect(openMoDesktopAllowed('computer')).toBe(false);
  }
  setActiveSelfHostedRelay(route);
  setMobileAuthOwner(null);
  expect(openMoDesktopAllowed('computer')).toBe(false);
});

it.each(['', 'phone', sharedTaskHostPeer('task', 'computer'), providerShareHostPeer('model', 'computer'),
  deviceShareHostPeer('guest', 'computer')])('rejects self or a scoped invitation target %#', target => {
  expect(openMoDesktopAllowed(target)).toBe(false);
});

it('does not permit a queued command after switching back to the previous account and relay', () => {
  const previous = captureDesktopScope('computer');
  const stopped = vi.fn();
  const cleanup = previous.monitor(stopped);
  try {
    previous.assert();
    setActiveSelfHostedRelay({ ...route, official: undefined, relayId: 'custom', baseUrl: 'https://custom.example' });
    expect(openMoDesktopAllowed('computer')).toBe(true);
    setActiveSelfHostedRelay(route);
    setMobileAuthOwner('43');
    setMobileAuthOwner('42');
    expect(stopped).toHaveBeenCalledOnce();
    expect(previous.assert).toThrow('ACCESS_REVOKED');
    expect(captureDesktopScope('computer').current()).toBe(true);
  } finally { cleanup(); }
});
