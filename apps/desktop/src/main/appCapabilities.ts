import { IS_OPENMO_DESKTOP } from '@cindy/maker-shared/brand-identity';
import {
  activeOwnerScopeKey,
  getActiveAppSession,
  isAppSessionBoundaryPending,
  type AppSessionMode,
} from './appSessionState.js';
import { relayAccountId, relayScope } from './device-link/openmoRelayIdentity.js';
import { activeSelfHostedRelay } from './device-link/selfHostedRelayRouting.js';
import { throwIpcError } from './utils/ipcValidate.js';

export interface AppCapabilities {
  canUseCindyAccountServices: boolean;
  canUseCindyGateway: boolean;
  canUseDeviceLink: boolean;
  canUseSkillHubCloud: boolean;
  canUseCindyOAuthBroker: boolean;
  canUseCindyHeartbeat: boolean;
}

export function deriveAppCapabilities(
  mode: AppSessionMode,
  boundaryPending = false,
): AppCapabilities {
  const cloud = mode === 'cloud' && !boundaryPending;
  return {
    canUseCindyAccountServices: cloud,
    canUseCindyGateway: cloud,
    canUseDeviceLink: cloud,
    canUseSkillHubCloud: cloud,
    canUseCindyOAuthBroker: cloud,
    canUseCindyHeartbeat: cloud,
  };
}

export function getAppCapabilities(): AppCapabilities {
  const session = getActiveAppSession();
  const boundaryPending = isAppSessionBoundaryPending();
  const capabilities = deriveAppCapabilities(session.mode, boundaryPending);
  if (IS_OPENMO_DESKTOP && session.mode === 'local' && session.dataOwnerId && !boundaryPending && relayAccountId()) {
    capabilities.canUseDeviceLink = activeSelfHostedRelay()?.scopeKey === relayScope(activeOwnerScopeKey());
  }
  return capabilities;
}

export function requireAppCapability(
  capability: keyof AppCapabilities,
  message = 'This feature requires a Cindy account.',
): void {
  if (getAppCapabilities()[capability]) return;
  if (isAppSessionBoundaryPending()) {
    throwIpcError(
      'PRECONDITION_FAILED',
      'App session is switching; retry after the owner boundary settles.',
    );
  }
  throwIpcError('PERMISSION_DENIED', message);
}
