import { afterEach, expect, it, vi } from 'vitest';
import { currentOauthIdentityScope } from '../desktopIdentity';
import { acceptOpenMoRelayResult, bindOpenMoRelayAccess, relayScope } from '../../device-link/openmoRelayIdentity';

const account = vi.hoisted(() => ({ mode: 'local', pending: false, owner: 'local', open: true }));
vi.mock('electron', () => ({ safeStorage: {} }));
vi.mock('@cindy/maker-shared/brand-identity', () => ({
  get IS_OPENMO_DESKTOP() { return account.open; },
}));
vi.mock('../../authManager.js', () => ({
  getDeviceId: () => 'mac', getCurrentUserId: () => 'regional', getActiveAuthRealm: () => 'cn',
}));
vi.mock('../../appSessionState.js', () => ({
  getActiveAppSession: () => ({ mode: account.mode, dataOwnerId: account.owner }),
  isAppSessionBoundaryPending: () => account.pending,
  ownerScopedUserDataPath: () => { throw new Error('unexpected file access'); },
}));

function connected(id: string) {
  acceptOpenMoRelayResult({ status: 'connected', profile: { id, email: '', name: 'Example', balance: null } });
}

afterEach(() => {
  Object.assign(account, { mode: 'local', pending: false, owner: 'local', open: true });
  acceptOpenMoRelayResult({ status: 'signed-out' });
});

it('binds the settings identity to the verified OpenMo user without returning their credential', () => {
  expect(currentOauthIdentityScope()).toBeNull();
  connected('42');
  expect(currentOauthIdentityScope()).toBeNull();
  bindOpenMoRelayAccess('42', 'fixture');
  expect(currentOauthIdentityScope()).toEqual({ membershipId: '42', realm: 'global', deviceId: 'mac' });
  const owner = relayScope('local');
  account.pending = true;
  expect(currentOauthIdentityScope()).toBeNull();
  account.pending = false;
  connected('78');
  expect(relayScope('local')).not.toBe(owner);
  expect(currentOauthIdentityScope()).toBeNull();
  bindOpenMoRelayAccess('78', 'fixture');
  expect(currentOauthIdentityScope()?.membershipId).toBe('78');
  acceptOpenMoRelayResult({ status: 'signed-out' });
  expect(currentOauthIdentityScope()).toBeNull();
});

it('rejects unexpected profiles and preserves the original cloud identity path', () => {
  connected('42');
  bindOpenMoRelayAccess('42', 'fixture');
  account.mode = 'signed-out';
  expect(currentOauthIdentityScope()).toBeNull();
  account.mode = 'cloud';
  expect(currentOauthIdentityScope()).toBeNull();
  account.open = false;
  expect(currentOauthIdentityScope()).toBeNull();
  account.owner = 'regional';
  expect(currentOauthIdentityScope()).toEqual({ membershipId: 'regional', realm: 'cn', deviceId: 'mac' });
});
