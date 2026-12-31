import { OPENMO_ORIGIN } from '../../shared/openmo.js';
import {
  isBillingAmount, normalizeOpenMoBilling, openMoBillingItem, type OpenMoBalance,
  type OpenMoBilling, type OpenMoBillingItem,
} from '../../shared/openmoBilling.js';
import type { OpenMoBillingTarget, ResolveBillingTarget } from './openmoBillingTarget.js';

export interface BillingMessage {
  sessionId: string;
  clientId: string;
  billing: OpenMoBilling;
}

export function reconcileBill(bill: OpenMoBilling, rows: OpenMoBillingItem[], final: boolean): OpenMoBilling {
  const pending = new Set(bill.requestIds);
  for (const item of bill.items) pending.delete(item.clientRequestId);
  const added = rows.filter(row => pending.delete(row.clientRequestId));
  const items = [...bill.items, ...added];
  const status = !pending.size && items.length ? (bill.incomplete ? 'unavailable' : 'settled') :
    final ? 'unavailable' : 'pending';
  return normalizeOpenMoBilling({ ...bill, items, status,
    recordedActualUsd: items.reduce((sum, item) => sum + item.actualCost, 0) }) ?? bill;
}

function decodeBalance(value: unknown): OpenMoBalance | null {
  if (!value || typeof value !== 'object') return null;
  const { scope, remaining, quota, quota_used: quotaUsed } = value as Record<string, unknown>;
  if (scope !== 'user_balance' && scope !== 'key_quota' && scope !== 'subscription') return null;
  if (!(remaining === null || (typeof remaining === 'number' && Number.isFinite(remaining))) ||
      !(quota == null || isBillingAmount(quota)) || !(quotaUsed == null || isBillingAmount(quotaUsed))) return null;
  return { scope, remaining, quota: quota ?? null, quotaUsed: quotaUsed ?? null };
}

interface BillingPorts {
  resolve: ResolveBillingTarget;
  request: typeof fetch;
  persist(message: BillingMessage, items: OpenMoBillingItem[], final: boolean): Promise<OpenMoBilling | null>;
  balance(target: OpenMoBillingTarget, balance: OpenMoBalance): void;
}

type Entry = { message: BillingMessage; attempts: number };
type Group = { key: string; entries: Map<string, Entry>; controller: AbortController; timer?: ReturnType<typeof setTimeout>; running: boolean };
const delays = [500, 1500, 3500, 7000, 12000];

export class OpenMoBillingReconciler {
  private groups = new Map<string, Group>();

  constructor(private ports: BillingPorts) {}

  enqueue(message: BillingMessage) {
    const { billing, sessionId, clientId } = message;
    if (billing.status !== 'pending' || !billing.requestIds.length) return;
    const key = billing.scopeKey + ':' + billing.agent;
    let group = this.groups.get(key);
    if (!group) {
      group = { key, controller: new AbortController(), entries: new Map(), running: false };
      this.groups.set(key, group);
    }
    const id = JSON.stringify([sessionId, clientId]);
    const existing = group.entries.get(id);
    if (existing && existing.message.billing.requestIds.length >= billing.requestIds.length) return;
    group.entries.set(id, { message, attempts: 0 });
    this.schedule(group);
  }

  private current(bill: OpenMoBilling) {
    const target = this.ports.resolve(bill.providerId, bill.agent);
    return target?.scope.scopeKey === bill.scopeKey && !target.signal?.aborted ? target : null;
  }

  private schedule(group: Group) {
    if (group.running || group.timer || group.controller.signal.aborted) return;
    const delay = Math.min(...Array.from(group.entries.values(), e => delays[e.attempts] ?? delays[delays.length - 1]!));
    group.timer = setTimeout(() => {
      group.timer = undefined;
      void this.poll(group);
    }, delay);
    group.timer.unref?.();
  }

  private async poll(group: Group) {
    const entries = [...group.entries];
    const bill = entries[0]![1].message.billing;
    const ids = new Set<string>();
    for (const [, entry] of entries) {
      const b = entry.message.billing;
      const settled = new Set(b.settledRequestIds);
      for (const id of b.requestIds) if (!settled.has(id)) ids.add(id);
    }
    group.running = true;
    const pending = [...ids];
    const results: OpenMoBillingItem[] = [];
    let stop = false;
    let balance: OpenMoBalance | null = null;
    const signal = group.controller.signal;
    for (let offset = 0; offset < pending.length && !signal.aborted; offset += 50) {
      const target = this.current(bill);
      if (!target) { stop = true; break; }
      const batch = pending.slice(offset, offset + 50);
      try {
        const signals = [signal, AbortSignal.timeout(10000)];
        if (target.signal) signals.push(target.signal);
        const response = await this.ports.request(OPENMO_ORIGIN + '/v1/sub2api/billing/requests', {
          method: 'POST', redirect: 'error', credentials: 'omit', cache: 'no-store',
          headers: { Authorization: 'Bearer ' + target.credential, 'Content-Type': 'application/json' },
          body: JSON.stringify({ client_request_ids: batch }), signal: AbortSignal.any(signals),
        });
        if (!response.ok || response.redirected) {
          void response.body?.cancel().catch(() => undefined);
          if (response.status === 401 || response.status === 403) { stop = true; break; }
          continue;
        }
        const data = await response.json();
        if (data?.currency !== 'USD' || !Array.isArray(data.items) || !this.current(bill)) continue;
        balance = decodeBalance(data.balance) ?? balance;
        for (const row of data.items) {
          if (!row || !batch.includes(row.client_request_id) || row.request_id !== 'client:' + row.client_request_id) continue;
          const item = openMoBillingItem({
            clientRequestId: row.client_request_id, model: row.model, totalCost: row.total_cost,
            actualCost: row.actual_cost, cacheReadCost: row.cache_read_cost, cacheCreationCost: row.cache_creation_cost,
            rateMultiplier: row.rate_multiplier, billingType: row.billing_type,
          });
          if (item) results.push(item);
        }
      } catch {
        if (!this.current(bill)) { stop = true; break; }
      }
    }
    if (signal.aborted) return;
    const target = this.current(bill);
    if (!target) stop = true;
    if (balance && target && !stop) this.ports.balance(target, balance);
    for (const [id, entry] of entries) {
      if (signal.aborted || group.entries.get(id) !== entry) continue;
      const { message } = entry;
      const valid = this.current(message.billing);
      const final = ++entry.attempts >= delays.length || stop || !valid;
      if (!results.length && !final) continue;
      try {
        const saved = await this.ports.persist(message, valid ? results : [], final);
        if (group.entries.get(id) !== entry) continue;
        if (!saved || saved.status !== 'pending' || final) group.entries.delete(id);
        else entry.message = { ...message, billing: saved };
      } catch {
        if (final && group.entries.get(id) === entry) group.entries.delete(id);
      }
    }
    group.running = false;
    if (group.entries.size) this.schedule(group);
    else if (this.groups.get(group.key) === group) this.groups.delete(group.key);
  }

  invalidateChangedCredentials() {
    for (const [key, group] of this.groups) {
      const entries = [...group.entries.values()];
      if (entries.every(({ message }) => this.current(message.billing))) continue;
      clearTimeout(group.timer);
      group.controller.abort();
      this.groups.delete(key);
      for (const { message } of entries) {
        if (this.current(message.billing)) this.enqueue(message);
        else void this.ports.persist(message, [], true).catch(() => undefined);
      }
    }
  }

  dispose() {
    for (const group of this.groups.values()) {
      clearTimeout(group.timer);
      group.controller.abort();
    }
    this.groups.clear();
  }
}
