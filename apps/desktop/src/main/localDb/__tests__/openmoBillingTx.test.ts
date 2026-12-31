import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { normalizeOpenMoBilling, type OpenMoBilling } from '../../../shared/openmoBilling.js';
import { buildTurnUsageDetails } from '../../../shared/turnUsageDetails.js';
import { usdMoney } from '../../../shared/regionalMoney.js';
import { reconcileBill } from '../../usage/openmoBillingReconciler.js';
import { localDayKey } from '../dailySpend.js';
import type { DbClient } from '../client/DbClient.js';
import { patchMessageAgentMetaWithResultRow } from '../messageMutations.js';
import { tx } from '../worker/opHandlers/tx.js';

const recordedAt = new Date(2026, 11, 30, 23, 59, 59).getTime();
const bill = normalizeOpenMoBilling({ scopeKey: 'a'.repeat(64), providerId: 'openmo', agent: 'pi',
  authMode: 'openmo-api-key', recordedAt, status: 'pending', recordedActualUsd: 0, requestIds: ['request-A', 'request-B'], items: [] })!;
const item = { clientRequestId: 'request-A', model: 'deepseek', actualCost: 0.3, totalCost: 0.6,
  cacheReadCost: 0, cacheCreationCost: 0, rateMultiplier: 0.5, billingType: 'balance' as const };
const half = reconcileBill(bill, [item], false);
const full = reconcileBill(half, [item, { ...item, clientRequestId: 'request-B' }], false);
const details = buildTurnUsageDetails({ openmoBilling: bill, inputTokens: 10 })!;

describe('OpenMo usage transaction', () => {
  let db: Database.Database;
  beforeEach(() => {
    db = new Database(':memory:');
    db.exec(`
      CREATE TABLE messages(session_id TEXT, client_id TEXT, role TEXT, rewind_at INTEGER, agent_meta TEXT);
      CREATE TABLE daily_model_usage(day TEXT, agent_kind TEXT, model TEXT, cost_currency TEXT,
        cost_amount REAL DEFAULT 0, acp_missing_price INTEGER, cost_is_approximate INTEGER DEFAULT 0, input_tokens INTEGER DEFAULT 0,
        output_tokens INTEGER DEFAULT 0, cache_read_tokens INTEGER DEFAULT 0, cache_create_tokens INTEGER DEFAULT 0,
        updated_at INTEGER, PRIMARY KEY(day, agent_kind, model, cost_currency));
      CREATE TABLE daily_spend(day TEXT, cost_currency TEXT, cost_amount REAL DEFAULT 0,
        cost_is_approximate INTEGER DEFAULT 0, updated_at INTEGER, PRIMARY KEY(day, cost_currency));
      CREATE TABLE sessions(id TEXT PRIMARY KEY, total_cost_usd REAL DEFAULT 0, total_cost_amount REAL DEFAULT 0,
        total_cost_currency TEXT);
      INSERT INTO sessions(id) VALUES ('task');`);
    db.prepare("INSERT INTO messages VALUES ('task','a','assistant',NULL,?)").run(
      JSON.stringify({ untouched: true, turnUsageDetails: details }));
  });
  afterEach(() => { db.close(); });
  const write = (previous: OpenMoBilling, next: OpenMoBilling) => tx(db, { name: 'usage.settleOpenMoBilling', args: {
    sessionId: 'task', clientId: 'a', previous, day: localDayKey(next.recordedAt),
    patch: { turnCost: usdMoney(next.recordedActualUsd), turnUsageDetails: { ...details, openmoBilling: next } },
  } });

  it('commits net changes once, including partial recovery after midnight', () => {
    expect(write(bill, half)).toBeTruthy();
    expect(write(bill, half)).toBeNull();
    expect(db.prepare('SELECT total_cost_amount FROM sessions').get()).toEqual({ total_cost_amount: 0.3 });
    expect(write(half, full)).toMatchObject({ next: { untouched: true, turnCost: { amount: 0.6 } } });
    expect(write(half, full)).toBeNull();
    expect(db.prepare('SELECT total_cost_amount FROM sessions').get()).toEqual({ total_cost_amount: 0.6 });
    expect(db.prepare('SELECT day, cost_amount FROM daily_spend').all()).toEqual([{ day: '2026-12-30', cost_amount: 0.6 }]);
    expect(db.prepare('SELECT input_tokens, cost_amount FROM daily_model_usage').all()).toEqual([{ input_tokens: 0, cost_amount: 0.6 }]);
  });

  it('settles only the new request after extending a settled message, including a duplicate delivery', async () => {
    expect(write(bill, full)).toBeTruthy();
    const client = { withMemberDatabase: <T>(operation: (database: Database.Database) => T) => operation(db) } as DbClient;
    const extension = buildTurnUsageDetails({ openmoBilling: {
      ...bill, requestIds: [...bill.requestIds, 'request-later'],
    } })!;
    const extend = async () => {
      const result = await patchMessageAgentMetaWithResultRow(client, 'task', 'a', { turnUsageDetails: extension }, () => {});
      const updated = result!.next.turnUsageDetails as typeof details;
      expect(updated.inputTokens).toBe(10);
      return updated.openmoBilling!;
    };
    const pending = await extend();
    expect(pending).toMatchObject({
      status: 'pending', recordedActualUsd: 0.6, settledRequestIds: ['request-A', 'request-B'],
    });
    const extended = reconcileBill(pending, [item, { ...item, clientRequestId: 'request-later', actualCost: 0.1 }], false);
    expect(write(pending, extended)).toBeTruthy();
    expect(write(pending, extended)).toBeNull();
    expect(await extend()).toMatchObject({ status: 'settled', recordedActualUsd: 0.7 });
    expect(db.prepare('SELECT total_cost_amount FROM sessions').get()).toEqual({ total_cost_amount: 0.7 });
    expect(db.prepare('SELECT cost_amount FROM daily_spend').get()).toEqual({ cost_amount: 0.7 });
    expect(db.prepare('SELECT cost_amount FROM daily_model_usage').get()).toEqual({ cost_amount: 0.7 });
  });

  it('rolls back message, session and day if any ledger fails, then preserves CNY on retry', () => {
    db.exec(`UPDATE sessions SET total_cost_currency='CNY',total_cost_amount=5;
      CREATE TRIGGER failure BEFORE INSERT ON daily_model_usage BEGIN SELECT RAISE(ABORT, 'failed'); END`);
    expect(() => write(bill, half)).toThrow('failed');
    expect(db.prepare('SELECT total_cost_usd FROM sessions').get()).toEqual({ total_cost_usd: 0 });
    expect(db.prepare('SELECT * FROM daily_spend').all()).toEqual([]);
    db.exec('DROP TRIGGER failure');
    expect(write(bill, half)).toBeTruthy();
    expect(db.prepare('SELECT total_cost_amount,total_cost_usd FROM sessions').get()).toEqual({ total_cost_amount: 5, total_cost_usd: 0.3 });
  });
});
