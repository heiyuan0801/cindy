import { afterEach, expect, it, vi } from 'vitest';
import { openMoProfile } from '../../../shared/openmoAccount';
import { acceptOpenMoRelayResult, onOpenMoRelayChange, relayAccountId, relayScope } from '../openmoRelayIdentity';

const build = vi.hoisted(() => ({ IS_OPENMO_DESKTOP: true }));
vi.mock('@cindy/maker-shared/brand-identity', () => build);
const connect = (id: string | number) =>
  acceptOpenMoRelayResult({ status: 'connected', profile: openMoProfile({ id, username: 'Example' })! });
afterEach(() => {
  build.IS_OPENMO_DESKTOP = true;
  acceptOpenMoRelayResult({ status: 'signed-out' });
});

it('keeps regional identities separate from verified website profiles', () => {
  build.IS_OPENMO_DESKTOP = false;
  connect(52);
  expect(relayAccountId(() => 'regional')).toBe('regional');
  expect(relayScope('local')).toBe('local');
});

it('isolates relay state on account changes and logout without reading regional tokens', () => {
  const regional = vi.fn(() => 'regional');
  const notify = vi.fn();
  const off = onOpenMoRelayChange(notify);
  expect(relayAccountId(regional)).toBeNull();
  connect(52);
  const scope = relayScope('local');
  expect(relayAccountId(regional)).toBe('52');
  connect('52');
  acceptOpenMoRelayResult({ status: 'pending' });
  expect(notify).toHaveBeenCalledOnce();
  connect('12345678901234567890');
  expect(relayAccountId(regional)).toBe('12345678901234567890');
  expect(relayScope('local')).not.toBe(scope);
  acceptOpenMoRelayResult({ status: 'signed-out' });
  expect(relayAccountId(regional)).toBeNull();
  expect(notify).toHaveBeenCalledTimes(3);
  expect(regional).not.toHaveBeenCalled();
  off();
});
