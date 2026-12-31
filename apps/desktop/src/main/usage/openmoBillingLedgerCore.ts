import type { BillingWrite } from '../localDb/worker/opHandlers/openmoBillingTx.js';
import { normalizeRegionalMoney, sessionSpendAmounts, usdMoney, userRoundCostProjection } from '../../shared/regionalMoney.js';
import { normalizeOpenMoBilling, type OpenMoBalance, type OpenMoBillingItem } from '../../shared/openmoBilling.js';
import type { MessageTurnCostPayload } from '../../shared/turnCostPayload.js';
import type { TurnUsageDetails } from '../../shared/turnUsageDetails.js';
import { captureDataOwnerBroadcastScope, isDataOwnerBroadcastScopeCurrent } from '../device-link/broadcast-tap.js';
import { getCurrentDbClientSnapshot, type CurrentDbClientSnapshot } from '../localDb/client/current.js';
import { localDayKey } from '../localDb/dailySpend.js';
import { applyScheduleRunCostMetaChange } from '../scheduler-host/runCostLedger.js';
import { broadcastSessionSpend } from '../sessionSpendBroadcasterCore.js';
import { broadcastTurnCostPayload } from '../turnCostBroadcasterCore.js';
import { enqueueDurableWrite, readPriorUserRoundCost } from '../usageBroadcastPorts.js';
import { rebroadcastTodaySpend } from '../usageBroadcasterCore.js';
import { openMoTarget } from './openmoBillingTarget.js';
import { OpenMoBillingReconciler, reconcileBill, type BillingMessage } from './openmoBillingReconciler.js';

export function createOpenMoLedger(owner: CurrentDbClientSnapshot, account: (providerId: string, balance: OpenMoBalance) => string | undefined) {
  const db = owner.client;
  const current = () => getCurrentDbClientSnapshot() === owner;
  const balances = new Map<string, MessageTurnCostPayload['openmoBalance']>();
  const writes = new Map<string, Promise<unknown>>();
  const readTarget = (bill: BillingMessage['billing']) => {
    const target = current() && openMoTarget(bill.providerId, bill.agent);
    return target && target.scope.scopeKey === bill.scopeKey ? target : null;
  };

  function persist(message: BillingMessage, items: OpenMoBillingItem[], final: boolean) {
    const { sessionId, clientId } = message;
    const scope = captureDataOwnerBroadcastScope();
    const valid = () => current() && isDataOwnerBroadcastScopeCurrent(scope);
    const write = async () => {
      if (!valid()) return null;
      const prior = await readPriorUserRoundCost(sessionId, clientId);
      const usage = prior.targetUsage;
      const previous = usage?.openmoBilling;
      if (!usage || previous?.status !== 'pending' || previous.scopeKey !== message.billing.scopeKey ||
          previous.recordedAt !== message.billing.recordedAt || !valid()) return null;
      const target = readTarget(previous);
      const bill = reconcileBill(previous, target ? items : [], final || !target);
      if (previous.items.length === bill.items.length && previous.status === bill.status) return previous;
      const grouped = new Map<string, number>();
      for (const item of bill.items) grouped.set(item.model, (grouped.get(item.model) ?? 0) + item.actualCost);
      const money = bill.items.length ? usdMoney(bill.recordedActualUsd) : null;
      const details: TurnUsageDetails = {
        ...usage, estimatedAmounts: undefined, actualAmounts: money ? [money] : undefined,
        perModelCost: [...grouped].map(([model, amount]) => ({
          model, money: usdMoney(amount), billingSource: 'provider', providerId: bill.providerId, providerName: usage.providerName,
        })),
      };
      const round = userRoundCostProjection(prior, money, details);
      const turnUsageDetails = { ...details, openmoBilling: bill,
        userTurnAmounts: round?.userTurnAmounts, userTurnConversationAmounts: round?.userTurnConversationAmounts };
      const amounts = {
        ...(money && { turnCostUsd: money.amount, turnCostIsEstimate: false }),
        ...(round && { userTurnCostIsEstimate: round.isEstimate,
          ...(round.money.currency === 'USD' && { userTurnCostUsd: round.money.amount }) }),
      };
      const args: BillingWrite = {
        sessionId, clientId, previous, day: localDayKey(bill.recordedAt),
        patch: { ...amounts, turnUsageDetails, ...(money && { turnCost: money }), ...(round && { userTurnCost: round.money }) },
      };
      const result = await db.tx('usage.settleOpenMoBilling', args);
      if (!valid()) return null;
      if (!result) throw new Error('OpenMo settlement changed');
      await applyScheduleRunCostMetaChange(result.previous, result.next).catch(() => undefined);
      if (!valid()) return null;
      const snapshot = balances.get(bill.providerId);
      broadcastTurnCostPayload({
        sessionId, clientId, ...amounts, turnUsageDetails,
        ...(money && { turnMoney: money }), ...(round && { userTurnMoney: round.money }),
        ...(snapshot?.scopeKey === bill.scopeKey && readTarget(bill) && { openmoBalance: snapshot }),
      }, scope);
      if (bill.recordedActualUsd > previous.recordedActualUsd) {
        const row = await db.queryOne<{ legacy: number; approximate: number; usdApproximate: number; amount: number; currency: string }>(
          `SELECT total_cost_usd AS legacy, total_cost_usd_is_approximate AS usdApproximate,
          total_cost_amount AS amount, total_cost_currency AS currency, total_cost_is_approximate AS approximate
          FROM sessions WHERE id = ?`, [sessionId]);
        if (row && valid()) {
          const tagged = normalizeRegionalMoney({ amount: row.amount, currency: row.currency,
            approximate: Boolean(row.approximate), kind: 'actual-cost' });
          broadcastSessionSpend({ sessionId, ...sessionSpendAmounts(row.legacy, tagged, Boolean(row.usdApproximate)) }, scope);
          void rebroadcastTodaySpend(scope);
        }
      }
      return bill;
    };
    const last = writes.get(sessionId) ?? Promise.resolve();
    const next = last.catch(() => undefined).then(() => valid() ?
      enqueueDurableWrite('openmo-billing:' + sessionId, write) : null);
    writes.set(sessionId, next);
    return next.finally(() => { if (writes.get(sessionId) === next) writes.delete(sessionId); });
  }

  const reconciler = new OpenMoBillingReconciler({
    resolve: (providerId, agent) => current() ? openMoTarget(providerId, agent) : null,
    request: (url, init) => fetch(url, init),
    persist,
    balance(target, balance) {
      const { scope } = target;
      const userId = scope.authMode === 'openmo-authorized' ? account(scope.providerId, balance) : undefined;
      balances.set(scope.providerId, { ...scope, ...balance, ...(userId && { userId }) });
    },
  });

  async function recover() {
    const since = Date.now() - 86400000;
    const rows = await db.query<{ sessionId: string; clientId: string; billing: string }>(
      `SELECT session_id AS sessionId, client_id AS clientId,
        json_extract(agent_meta, '$.turnUsageDetails.openmoBilling') AS billing FROM messages
        WHERE created_at >= ? AND role = 'assistant' AND rewind_at IS NULL AND json_valid(agent_meta)
        AND json_extract(agent_meta, '$.turnUsageDetails.openmoBilling.status') = 'pending'
        ORDER BY created_at DESC LIMIT 500`, [since]);
    for (const row of rows) {
      if (!current()) return;
      const billing = normalizeOpenMoBilling(JSON.parse(row.billing));
      if (billing?.status === 'pending' && billing.recordedAt >= since && readTarget(billing)) {
        reconciler.enqueue({ sessionId: row.sessionId, clientId: row.clientId, billing });
      }
    }
  }

  return {
    enqueue(message: BillingMessage) { if (current()) reconciler.enqueue(message); },
    refresh() {
      reconciler.invalidateChangedCredentials();
      for (const [providerId, snapshot] of balances) {
        if (!snapshot || openMoTarget(providerId, snapshot.agent)?.scope.scopeKey !== snapshot.scopeKey) balances.delete(providerId);
      }
      void recover().catch(() => undefined);
    },
    dispose() { reconciler.dispose(); balances.clear(); },
  };
}
