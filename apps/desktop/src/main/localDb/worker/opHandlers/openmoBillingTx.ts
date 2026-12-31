import type Database from 'better-sqlite3';
import type { OpenMoBilling } from '../../../../shared/openmoBilling.js';
import type { TurnUsageDetails } from '../../../../shared/turnUsageDetails.js';
import type { ModelUsageWrite } from './modelUsageTx.js';

export interface BillingWrite {
  sessionId: string;
  clientId: string;
  day: string;
  patch: Record<string, unknown> & { turnUsageDetails: TurnUsageDetails & { openmoBilling: OpenMoBilling } };
  previous: OpenMoBilling;
}

export function settleOpenMoBilling(db: Database.Database, args: BillingWrite, writeModel: (db: Database.Database, row: ModelUsageWrite) => void) {
  const { sessionId, clientId, patch, day } = args;
  return db.transaction(() => {
    const row = db.prepare(`SELECT agent_meta AS meta FROM messages
      WHERE session_id = ? AND client_id = ? AND role = 'assistant' AND rewind_at IS NULL`).get(sessionId, clientId) as { meta: string } | undefined;
    if (!row?.meta) return null;
    const previous = JSON.parse(row.meta) as Record<string, unknown>;
    const details = previous.turnUsageDetails as TurnUsageDetails | undefined;
    const prior = details?.openmoBilling;
    const bill = patch.turnUsageDetails.openmoBilling;
    if (prior?.status !== 'pending' || prior.scopeKey !== bill.scopeKey || prior.providerId !== bill.providerId ||
        prior.agent !== bill.agent || prior.recordedAt !== bill.recordedAt ||
        JSON.stringify(prior.requestIds) !== JSON.stringify(bill.requestIds) ||
        prior.recordedActualUsd !== args.previous.recordedActualUsd ||
        JSON.stringify(prior.settledRequestIds) !== JSON.stringify(args.previous.settledRequestIds)) return null;
    const settled = new Set(prior.settledRequestIds);
    const ids = new Set(prior.requestIds);
    const added = bill.items.filter(item => !settled.has(item.clientRequestId));
    const delta = bill.recordedActualUsd - prior.recordedActualUsd;
    if (!Number.isFinite(delta) || delta < 0 || !/^\d{4}-\d{2}-\d{2}$/.test(day) ||
        added.some(item => !ids.delete(item.clientRequestId) || !Number.isFinite(item.actualCost) || item.actualCost < 0) ||
        Math.abs(delta - added.reduce((sum, item) => sum + item.actualCost, 0)) > 1e-9) throw new Error('Invalid OpenMo settlement');
    const next = { ...previous, ...patch };
    const updated = db.prepare('UPDATE messages SET agent_meta = ? WHERE session_id = ? AND client_id = ?')
      .run(JSON.stringify(next), sessionId, clientId);
    if (updated.changes !== 1) throw new Error('OpenMo billing target changed');
    if (delta > 0) {
      const session = db.prepare(`UPDATE sessions SET
        total_cost_usd = total_cost_usd + CASE WHEN total_cost_currency = 'CNY' THEN ? ELSE 0 END,
        total_cost_amount = total_cost_amount + CASE WHEN total_cost_currency = 'CNY' THEN 0 ELSE ? END,
        total_cost_currency = CASE WHEN total_cost_currency = 'CNY' THEN 'CNY' ELSE 'USD' END
        WHERE id = ?`).run(delta, delta, sessionId);
      if (!session.changes) throw new Error('OpenMo billing session missing');
      db.prepare(`INSERT INTO daily_spend(day, cost_currency, cost_amount, cost_is_approximate, updated_at)
        VALUES (?, 'USD', ?, 0, ?) ON CONFLICT(day, cost_currency) DO UPDATE SET
        cost_amount = cost_amount + excluded.cost_amount, updated_at = MAX(updated_at, excluded.updated_at)`)
        .run(day, delta, bill.recordedAt);
      for (const item of added) if (item.actualCost > 0) writeModel(db, {
        day, agentKind: bill.agent, model: bill.agent === 'codex' ? item.model + '#billing=api' : item.model,
        currency: 'USD', amount: item.actualCost, approximate: false, recordedAt: bill.recordedAt,
        inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheCreateTokens: 0,
      });
    }
    return { previous, next };
  }).immediate();
}
