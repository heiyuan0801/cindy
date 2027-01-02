import { isScopedPeer } from '@cindy/device-link';
import { activeOwnerScopeKey, isAppSessionBoundaryPending, peekCommittedAppSession } from '../appSessionState.js';
import { relayAccountId, relayScope } from '../device-link/openmoRelayIdentity.js';
import { activeSelfHostedRelay } from '../device-link/selfHostedRelayRouting.js';

export function desktopConnectionScope(relay = activeSelfHostedRelay()): string {
  const session = peekCommittedAppSession();
  return JSON.stringify([session?.mode, session?.generation, session?.dataOwnerId, relayAccountId(),
    relay?.scopeKey, relay?.relayId, relay?.baseUrl, relay?.deviceId]);
}

export function openMoDesktopSession(peer: string): string | null {
  if (isScopedPeer(peer) || isAppSessionBoundaryPending() || !relayAccountId()) return null;
  const relay = activeSelfHostedRelay();
  if (!relay || relay.scopeKey !== relayScope(activeOwnerScopeKey())) return null;
  return desktopConnectionScope(relay);
}
