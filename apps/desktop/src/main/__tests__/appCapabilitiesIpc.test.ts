import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  mode: 'local' as 'local' | 'cloud',
  boundaryPending: false,
  ownerStable: true,
  openMo: false,
  ownerId: 'owner-a' as string | null,
  generation: 0,
}));

vi.mock('../appSessionState.js', () => ({
  getActiveAppSession: () => ({ mode: state.mode, dataOwnerId: state.ownerId, generation: state.generation }),
  activeOwnerScopeKey: () => [state.mode, state.ownerId, state.generation].join(':'),
  isAppSessionBoundaryPending: () => state.boundaryPending,
}));

vi.mock('@cindy/maker-shared/brand-identity', () => ({
  get IS_OPENMO_DESKTOP() { return state.openMo; },
}));

vi.mock('../authBoundaryQuarantine.js', () => ({
  isGhostSkillProjectionBoundaryStableForOwner: () => state.ownerStable,
}));

import { deriveAppCapabilities, getAppCapabilities, requireAppCapability } from '../appCapabilities.js';
import { acceptOpenMoRelayResult, relayScope } from '../device-link/openmoRelayIdentity.js';
import { setSelfHostedRelaySource } from '../device-link/selfHostedRelayRouting.js';
import { openMoProfile } from '../../shared/openmoAccount.js';

describe('requireAppCapability IPC errors', () => {
  beforeEach(() => {
    state.mode = 'local';
    state.boundaryPending = false;
    state.ownerStable = true;
    state.ownerId = 'owner-a';
    state.generation = 0;
    state.openMo = false;
  });

  afterEach(() => {
    setSelfHostedRelaySource(null);
    acceptOpenMoRelayResult({ status: 'signed-out' });
    state.openMo = false;
  });

  function pairOpenMo() {
    state.openMo = true;
    acceptOpenMoRelayResult({ status: 'connected', profile: openMoProfile({ id: '52', username: 'Example' })! });
    const scopeKey = relayScope('local:owner-a:0');
    setSelfHostedRelaySource(() => ({
      relayId: 'test', scopeKey, name: 'OpenMo', baseUrl: 'https://relay.openmo.dev',
      role: 'member', credential: 'fixture', signingSeed: 'fixture', deviceId: 'test-mac', ownerPublicKey: 'fixture',
    }));
  }

  it('allows only device linking for a paired OpenMo profile in a local session', () => {
    pairOpenMo();
    expect(getAppCapabilities()).toEqual({ ...deriveAppCapabilities('local'), canUseDeviceLink: true });
    expect(() => requireAppCapability('canUseDeviceLink')).not.toThrow();
    expect(() => requireAppCapability('canUseCindyGateway')).toThrow(/PERMISSION_DENIED/);
    setSelfHostedRelaySource(null);
    expect(getAppCapabilities().canUseDeviceLink).toBe(false);
    expect(() => requireAppCapability('canUseDeviceLink')).toThrow(/PERMISSION_DENIED/);
  });

  it('does not carry a paired relay across a sign-out, account change or local owner boundary', () => {
    pairOpenMo();
    state.boundaryPending = true;
    expect(getAppCapabilities().canUseDeviceLink).toBe(false);
    expect(() => requireAppCapability('canUseDeviceLink')).toThrow(/PRECONDITION_FAILED/);
    state.boundaryPending = false;
    state.generation++;
    expect(getAppCapabilities().canUseDeviceLink).toBe(false);
    state.generation = 0;
    state.ownerId = null;
    expect(getAppCapabilities().canUseDeviceLink).toBe(false);
    state.ownerId = 'owner-a';
    acceptOpenMoRelayResult({ status: 'connected', profile: openMoProfile({ id: '53', username: 'Other' })! });
    expect(getAppCapabilities().canUseDeviceLink).toBe(false);
    acceptOpenMoRelayResult({ status: 'signed-out' });
    expect(getAppCapabilities().canUseDeviceLink).toBe(false);
  });

  it('encodes unavailable account capabilities as permission errors', () => {
    expect(() => requireAppCapability('canUseSkillHubCloud')).toThrow(/\[PERMISSION_DENIED\]/);
  });

  it('encodes owner-boundary failures as retryable precondition errors', () => {
    state.mode = 'cloud';
    state.boundaryPending = true;
    expect(() => requireAppCapability('canUseDeviceLink')).toThrow(/\[PRECONDITION_FAILED\]/);
  });

  it('keeps normal cloud capabilities available when only the Ghost projection owner differs', () => {
    state.mode = 'cloud';
    state.ownerStable = false;
    expect(() => requireAppCapability('canUseCindyAccountServices')).not.toThrow();
    expect(() => requireAppCapability('canUseCindyGateway')).not.toThrow();
    expect(() => requireAppCapability('canUseDeviceLink')).not.toThrow();
    expect(() => requireAppCapability('canUseSkillHubCloud')).not.toThrow();
    expect(() => requireAppCapability('canUseCindyOAuthBroker')).not.toThrow();
    expect(() => requireAppCapability('canUseCindyHeartbeat')).not.toThrow();
  });
});
