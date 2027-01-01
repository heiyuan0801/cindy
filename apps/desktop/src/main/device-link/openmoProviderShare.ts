import { IS_OPENMO_DESKTOP } from '@cindy/maker-shared/brand-identity';
import { OPENMO_RELAY_ORIGIN, ProviderShareScopeChangedError } from '@cindy/device-link';
import { activeOwnerScopeKey, isAppSessionBoundaryPending } from '../appSessionState.js';
import { getDeviceId } from '../authManager.js';
import { serverApiFetch } from '../serverApiClient.desktop.js';
import { throwIpcError } from '../utils/ipcValidate.js';
import { activeSelfHostedRelay } from './selfHostedRelayRouting.js';
import { relayAccountId, relayScope } from './openmoRelayIdentity.js';

export const OPENMO_SHARE_WS = OPENMO_RELAY_ORIGIN.replace(/^https:/, 'wss:') + '/api/device-link/provider-shares/ws';

export function openMoShareSession() {
  if (!IS_OPENMO_DESKTOP || !relayAccountId() || isAppSessionBoundaryPending()) return null;
  const relay = activeSelfHostedRelay();
  if (!relay?.credential || relay.baseUrl !== OPENMO_RELAY_ORIGIN || relay.deviceId !== getDeviceId()
    || relay.scopeKey !== relayScope(activeOwnerScopeKey())) return null;
  return relay;
}

export async function openMoShareRequest<T>(path: string, options: {
  method: 'GET' | 'POST';
  body?: unknown;
  isCurrent: () => boolean;
}, codes: string[]): Promise<T> {
  const relay = openMoShareSession();
  if (!relay || !path.startsWith('/api/device-link/provider-shares')) {
    throwIpcError('DEVICE_LINK_NOT_CONNECTED', 'OpenMo official relay required');
  }
  const check = () => {
    const live = openMoShareSession();
    if (!options.isCurrent() || !live || live.credential !== relay.credential || live.scopeKey !== relay.scopeKey) {
      throw new ProviderShareScopeChangedError();
    }
    return OPENMO_RELAY_ORIGIN;
  };
  const result = await serverApiFetch<T>(path, {
    method: options.method, body: options.body, baseUrl: check, authorization: 'CindyRelay ' + relay.credential,
    skipSessionInvalidation: true, skipAutoRefresh: true, cache: 'no-store', redirect: 'error',
    timeoutMs: options.method === 'GET' ? 5_000 : 15_000,
    logLabel: '/api/device-link/provider-shares', redactErrorDetails: true, allowedRedactedErrorCodes: codes,
  });
  check();
  return result;
}
