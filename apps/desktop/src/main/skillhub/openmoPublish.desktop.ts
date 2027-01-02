import { isAppSessionBoundaryPending, onAppSessionInvalidated } from '../appSessionState.js';
import { onOpenMoRelayChange, readOpenMoRelayAccess, relayAccountId } from '../device-link/openmoRelayIdentity.js';
import { hasOpenMoPublicMarket } from './hubApi.js';
import { OpenMoPublishSession } from './openmoPublishSession.js';

export function createDesktopSubmissions() {
  const session = new OpenMoPublishSession({
    fetch: (url, init) => fetch(url, init),
    account: () => !isAppSessionBoundaryPending() && hasOpenMoPublicMarket() ? relayAccountId() : null,
    access: readOpenMoRelayAccess,
    now: Date.now,
  });
  const offAccount = onOpenMoRelayChange(() => session.invalidate());
  const offOwner = onAppSessionInvalidated(() => session.invalidate());
  return {
    execute: (request: unknown) => session.execute(request),
    dispose: () => {
      offAccount();
      offOwner();
      session.invalidate();
    },
  };
}
