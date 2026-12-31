import type { AgentEvent, Session } from '@cindy/maker-core';
import type { OpenMoBilling } from '../../shared/openmoBilling.js';
import { buildTurnUsageDetails, type TurnUsageDetails } from '../../shared/turnUsageDetails.js';
import { recordTurnUsageOnMessage } from './turnUsagePorts.js';
import { openMoRequests } from '../usage/openmoTurnRequestTracker.js';

function trackAdditionalRequests(sessionId: string, clientId: string, billing: OpenMoBilling) {
  openMoRequests.onExtension(billing, next => {
    const turnUsageDetails = buildTurnUsageDetails({
      providerId: next.providerId, billingSource: 'provider', openmoBilling: next,
    });
    void recordTurnUsageOnMessage({ sessionId, clientId, turnUsageDetails });
  });
}

export async function recordOpenMoTurn(
  session: Session, event: AgentEvent, clientId: string | undefined, billing: OpenMoBilling,
  details?: TurnUsageDetails | null,
) {
  if (!clientId) return;
  const turnUsageDetails = buildTurnUsageDetails({
    ...details, providerId: billing.providerId, billingSource: 'provider', openmoBilling: billing,
    model: details?.model ?? session.model,
    perModelCost: undefined, estimatedAmounts: undefined, actualAmounts: undefined,
    hasUnpricedUsage: false,
  });
  const saved = await recordTurnUsageOnMessage({ sessionId: session.id, clientId, turnUsageDetails, turnOrigin: event.turnOrigin });
  if (saved) trackAdditionalRequests(session.id, clientId, billing);
}
