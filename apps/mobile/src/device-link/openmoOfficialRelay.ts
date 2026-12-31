import { AppState } from 'react-native';
import { OPENMO_RELAY_ORIGIN, OpenMoRelaySession } from '@cindy/device-link';
import { getMobileAuthOwner, isMobileAuthOwnerCurrent, subscribeMobileAuthOwner } from '@/auth/authOwnerGeneration';
import { openMo } from '@/config/openmo';
import { mobileRelayAuthCrypto } from './relayAuthCrypto';
import './selfHostedRelay';
import {
  getActiveSelfHostedRelay, setActiveSelfHostedRelay, subscribeSelfHostedRelayRoute, waitForSelfHostedRelayRoute,
} from './selfHostedRelayRouting';

export function connectOfficialRelay(accountId: string, deviceId: string, access: () => Promise<string | null>) {
  const owner = getMobileAuthOwner();
  let disposed = false;
  const current = () => !disposed && !!openMo && owner.accountId === accountId && isMobileAuthOwnerCurrent(owner);
  const session = new OpenMoRelaySession({
    crypto: mobileRelayAuthCrypto,
    fetch: (url, init) => fetch(url, init),
    changed(lease) {
      const active = getActiveSelfHostedRelay();
      if (active && !active.official) return;
      if (lease && current()) {
        setActiveSelfHostedRelay({
          official: true, name: 'OpenMo', baseUrl: OPENMO_RELAY_ORIGIN, relayId: lease.relayId,
          credential: lease.credential, signing: { deviceId, seed: lease.seed, ownerPublicKey: lease.ownerPublicKey },
        });
      } else if (!lease && active?.official && isMobileAuthOwnerCurrent(owner)) {
        setActiveSelfHostedRelay(null);
      }
    },
  });
  const sync = () => {
    if (!current()) {
      session.select(null);
      return;
    }
    void waitForSelfHostedRelayRoute().then(() => {
      if (!current()) return;
      const active = getActiveSelfHostedRelay();
      session.select(active && !active.official ? null : { accountId, deviceId, access });
    });
  };
  const stopRoute = subscribeSelfHostedRelayRoute(sync);
  const stopOwner = subscribeMobileAuthOwner(sync);
  const appState = AppState.addEventListener('change', next => {
    if (next === 'active') sync();
  });
  sync();
  return () => {
    disposed = true;
    stopRoute();
    stopOwner();
    appState.remove();
    session.select(null);
  };
}
