import type { AuthContextValue } from '@/auth/AuthContext';
import { openMo } from '@/config/openmo';

export type BillingFetch = AuthContextValue['apiFetch'];
export type BillingDays = 7 | 30 | 90;
export interface BillingSummary {
  balance: number;
  updatedAt: string;
  todayCost: number | null;
  todayRequests: number | null;
}
export interface BillingItem {
  id: number;
  model: string;
  createdAt: string;
  billingType: 'balance' | 'subscription';
  actualCost: number;
  totalCost: number;
  rate: number;
  cacheReadCost: number;
  cacheWriteCost: number;
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
}

const pageSize = 20;
const invalid = (): never => { throw new Error('INVALID_BILLING_RESPONSE'); };
const record = (value: unknown) => value && typeof value === 'object' && !Array.isArray(value)
  ? value as Record<string, unknown> : invalid();
const signedAmount = (value: unknown) => typeof value === 'number' && Number.isFinite(value) ? value : invalid();
const amount = (value: unknown) => signedAmount(value) >= 0 ? value as number : invalid();
const count = (value: unknown) => Number.isSafeInteger(value) ? amount(value) : invalid();
function timestamp(value: unknown) {
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,9})?(?:Z|[+-]\d\d:\d\d)$/.test(value)) return invalid();
  const time = value.replace(/\.(\d{1,9})/, (_, fraction: string) => '.' + fraction.padEnd(3, '0').slice(0, 3));
  return Number.isFinite(Date.parse(time)) ? time : invalid();
}

function item(raw: unknown): BillingItem {
  const row = record(raw);
  if (typeof row.model !== 'string' || !row.model.trim() || row.model.length > 512 ||
    (row.billing_type !== 'balance' && row.billing_type !== 'subscription')) return invalid();
  return {
    id: count(row.id) || invalid(), model: row.model, billingType: row.billing_type,
    createdAt: timestamp(row.created_at), actualCost: amount(row.actual_cost),
    totalCost: amount(row.total_cost), rate: amount(row.rate_multiplier),
    cacheReadCost: amount(row.cache_read_cost), cacheWriteCost: amount(row.cache_creation_cost),
    input: count(row.input_tokens), output: count(row.output_tokens),
    cacheRead: count(row.cache_read_tokens), cacheWrite: count(row.cache_creation_tokens),
  };
}

async function read(fetch: BillingFetch, path: string, signal?: AbortSignal) {
  if (openMo?.origin !== 'https://openmo.dev') throw new Error('BILLING_DISABLED');
  const data = record(await fetch<unknown>('/api/v1/mobile/billing/' + path, {
    baseUrl: openMo.origin, method: 'GET', cache: 'no-store', signal,
  }));
  if (data.currency !== 'USD') return invalid();
  return data;
}

export async function fetchOpenMoBillingSummary(fetch: BillingFetch, signal?: AbortSignal): Promise<BillingSummary> {
  const data = await read(fetch, 'summary', signal);
  if (data.unit !== 'usd' || data.precision !== 4) return invalid();
  return { balance: signedAmount(data.balance), updatedAt: timestamp(data.updated_at), todayCost: null, todayRequests: null };
}

export function billingFailure(error: unknown) {
  const e = error as { status?: number; reason?: string; message?: string } | null;
  if (e?.status === 401 || e?.status === 403 || e?.reason === 'expired' || e?.reason === 'invalid'
    || e?.message === 'UNAUTHENTICATED') return 'unauthorized';
  return 'failed';
}

export async function fetchOpenMoBillingRecords(fetch: BillingFetch, days: BillingDays, page: number, signal?: AbortSignal) {
  if (![7, 30, 90].includes(days) || !Number.isInteger(page) || page < 1 || page > 1000) throw new Error('INVALID_BILLING_RANGE');
  let data: Record<string, unknown>;
  try {
    data = await read(fetch, 'records?page=' + page + '&page_size=' + pageSize + '&days=' + days, signal);
  } catch (err) {
    const status = (err as { status?: number } | null)?.status;
    if (status === 404 || status === 501) return { status: 'unsupported' as const };
    throw err;
  }
  const summary = record(data.summary);
  if (data.page !== page || data.page_size !== pageSize || !Array.isArray(data.items)
    || data.items.length > pageSize || typeof data.has_more !== 'boolean'
    || (data.has_more && (!data.items.length || page >= 1000))) return invalid();
  const items = data.items.map(item);
  if (new Set(items.map(row => row.id)).size !== items.length) return invalid();
  return {
    status: 'ready' as const, items, hasMore: data.has_more,
    summary: {
      balance: signedAmount(summary.balance), updatedAt: timestamp(summary.updated_at),
      todayCost: summary.today_actual_cost === null ? null : amount(summary.today_actual_cost),
      todayRequests: summary.today_requests === null ? null : count(summary.today_requests),
    },
  };
}

export function billingUSD(value: number): string {
  if (value < 0) return '-' + billingUSD(-value);
  if (value > 0 && value < 1e-8) return '<$0.00000001';
  return '$' + value.toFixed(8).replace(/(\.\d{2}\d*?)0+$/, '$1');
}

export function billingRate(value: number) {
  return '×' + String(value);
}
