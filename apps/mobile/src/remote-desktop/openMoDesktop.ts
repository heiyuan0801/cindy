import { isScopedPeer } from '@cindy/device-link';
import { getMobileAuthOwner, isMobileAuthOwnerCurrent, subscribeMobileAuthOwner } from '@/auth/authOwnerGeneration';
import { openMo, allowedRelay } from '@/config/openmo';
import {
  getActiveSelfHostedRelay, getSelfHostedRelayRouteGeneration, subscribeSelfHostedRelayRoute,
} from '@/device-link/selfHostedRelayRouting';

export function openMoDesktopAllowed(deviceId: string) {
  if (!openMo) return true;
  const owner = getMobileAuthOwner();
  const route = getActiveSelfHostedRelay();
  return !!(openMo.remoteDesktop && owner.accountKey && !owner.switching && deviceId && !isScopedPeer(deviceId) &&
    route?.credential && route.signing && !route.shared && !route.agentNetOnly && route.signing.deviceId !== deviceId &&
    allowedRelay(route.baseUrl) && (!route.official || route.baseUrl === openMo.relay));
}

export function captureDesktopScope(deviceId: string) {
  const owner = getMobileAuthOwner();
  const generation = getSelfHostedRelayRouteGeneration();
  const current = () => isMobileAuthOwnerCurrent(owner) &&
    generation === getSelfHostedRelayRouteGeneration() && openMoDesktopAllowed(deviceId);
  return {
    current,
    assert() {
      if (!current()) throw new Error('ACCESS_REVOKED');
    },
    monitor(onExpired: () => void) {
      let expired = false;
      const check = () => {
        if (expired || current()) return;
        expired = true;
        onExpired();
      };
      const offOwner = subscribeMobileAuthOwner(check);
      const offRoute = subscribeSelfHostedRelayRoute(check);
      check();
      return () => { offOwner(); offRoute(); };
    },
  };
}
