import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getMobileAuthOwner, setMobileAuthOwner } from '@/auth/authOwnerGeneration';
import {
  billingRate, billingUSD, fetchOpenMoBillingRecords, fetchOpenMoBillingSummary, type BillingFetch,
} from '@/api/openmoBilling';
import { currentBillingOwner, OpenMoBillingStore } from '@/settings/openmoBillingStore';

vi.mock('@/config/openmo', () => ({ openMo: { origin: 'https://openmo.dev' } }));

const time = '2026-12-31T03:04:05Z';
const summary = { currency: 'USD', updated_at: time, precision: 4, balance: 0, unit: 'usd' };
const row = {
  id: 1001, model: 'test-model', created_at: time, billing_type: 'balance', rate_multiplier: 0.5,
  actual_cost: 0.61, total_cost: 1.22, cache_read_cost: 0.00004, cache_creation_cost: 0,
  input_tokens: 1200, output_tokens: 500, cache_read_tokens: 941, cache_creation_tokens: 0,
};
const page = {
  currency: 'USD', summary: { balance: 2.13, today_actual_cost: 0.61, today_requests: 1, updated_at: time },
  page: 1, page_size: 20, items: [row], has_more: false,
};
function reply(data: unknown): BillingFetch {
  return async <T>() => data as T;
}
const reject = (status: number): BillingFetch => async () => { throw { status }; };

describe('OpenMo mobile billing', () => {
  let store: OpenMoBillingStore;
  let stop: () => void;
  beforeEach(() => {
    setMobileAuthOwner('42');
    store = new OpenMoBillingStore();
    stop = store.subscribe(() => {});
  });
  afterEach(() => {
    stop();
    setMobileAuthOwner(null);
  });

  it('gets charges from the website without model or relay credentials', async () => {
    const api = vi.fn(reply(page));
    const result = await fetchOpenMoBillingRecords(api as BillingFetch, 30, 1);
    expect(api).toHaveBeenCalledWith('/api/v1/mobile/billing/records?page=1&page_size=20&days=30',
      { baseUrl: 'https://openmo.dev', method: 'GET', cache: 'no-store', signal: undefined });
    expect(result).toMatchObject({ status: 'ready', summary: { balance: 2.13, todayCost: 0.61, todayRequests: 1 },
      items: [{ actualCost: 0.61, totalCost: 1.22, cacheReadCost: 0.00004, rate: 0.5 }] });
    expect(await fetchOpenMoBillingSummary(reply(summary))).toMatchObject({ balance: 0, todayCost: null });
    expect(billingRate(0.5)).toBe('×0.5');
    expect(billingUSD(0.00004)).toBe('$0.00004');
    expect(billingUSD(1e-10)).toBe('<$0.00000001');
    expect(billingUSD(0)).toBe('$0.00');
  });

  it('preserves negative balances after deferred charges without allowing negative costs', async () => {
    expect((await fetchOpenMoBillingSummary(reply({ ...summary, balance: -0.02 }))).balance).toBe(-0.02);
    const result = await fetchOpenMoBillingRecords(reply({ ...page, summary: { ...page.summary, balance: -0.02 } }), 7, 1);
    expect(result).toMatchObject({ summary: { balance: -0.02 } });
    expect(billingUSD(-0.02)).toBe('-$0.02');
  });

  it('rejects invalid amounts, currency, counts, timestamps and pagination', async () => {
    for (const bad of [{ balance: NaN }, { balance: Infinity }, { unit: 'credit' }, { precision: -1 },
      { updated_at: 'yesterday' }, { currency: 'EUR' }]) {
      await expect(fetchOpenMoBillingSummary(reply({ ...summary, ...bad }))).rejects.toThrow('INVALID_BILLING_RESPONSE');
    }
    for (const bad of [{ currency: 'EUR' }, { page: 2 }, { page_size: 30 }, { has_more: 0 }, { items: [row, row] },
      { items: [{ ...row, actual_cost: -1 }] }, { items: [{ ...row, input_tokens: 3.5 }] },
      { items: [{ ...row, rate_multiplier: '0.5' }] }, { items: [{ ...row, cache_read_cost: NaN }] }]) {
      await expect(fetchOpenMoBillingRecords(reply({ ...page, ...bad }), 7, 1)).rejects.toThrow('INVALID_BILLING_RESPONSE');
    }
  });

  it.each([404, 501])('keeps a verified summary when records return %i', async status => {
    const api: BillingFetch = async <T>(path: string) => {
      if (path.endsWith('/summary')) return summary as T;
      throw { status };
    };
    await store.load(getMobileAuthOwner(), api, 'refresh');
    expect(store.snapshot()).toMatchObject({ state: 'unsupported', items: [], summary: { balance: 0, todayRequests: null } });
  });

  it.each([401, 403])('drops records and balance after a %i response', async status => {
    const owner = getMobileAuthOwner();
    await store.load(owner, reply(page), 'refresh');
    expect(store.snapshot().items).toHaveLength(1);
    await store.load(owner, reject(status), 'refresh');
    expect(store.snapshot()).toMatchObject({ state: 'unauthorized', summary: null, items: [] });
  });

  it('drops a late response after logout and rejects a stale owner even after re-login', async () => {
    const owner = getMobileAuthOwner();
    await store.load(owner, reply(page), 'refresh');
    let finish!: () => void;
    const delayed: BillingFetch = <T>() => new Promise<T>(resolve => { finish = () => resolve(page as T); });
    const pending = store.load(owner, delayed, 'refresh');
    setMobileAuthOwner(null);
    expect(store.snapshot().summary).toBeNull();
    setMobileAuthOwner('50');
    expect(currentBillingOwner(owner.accountId, owner.generation)).toBeNull();
    setMobileAuthOwner('42');
    expect(currentBillingOwner('42', owner.generation)).toBeNull();
    finish();
    await pending;
    await store.load(owner, reply(page), 'refresh');
    expect(store.snapshot().items).toEqual([]);
    expect(store.snapshot().summary).toBeNull();
  });

  it('keeps a zero charge, deduplicates page overlap and switches ranges', async () => {
    const owner = getMobileAuthOwner();
    await store.load(owner, reply({ ...page, has_more: true }), 'refresh');
    const next = { ...row, id: 1002, billing_type: 'subscription', actual_cost: 0 };
    await store.load(owner, reply({ ...page, page: 2, items: [row, next] }), 'more');
    expect(store.snapshot().items).toMatchObject([{ id: 1001 }, { id: 1002, billingType: 'subscription', actualCost: 0 }]);
    await store.load(owner, reply({ ...page, items: [] }), 'refresh', 90);
    expect(store.snapshot()).toMatchObject({ days: 90, state: 'ready', items: [], more: false });
  });

  it('keeps the billing surface read-only and omits gift-card actions in OpenMo', () => {
    const source = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8');
    for (const path of ['app/settings/billing.tsx', 'src/settings/OpenMoBilling.tsx']) {
      expect(source(path)).not.toMatch(/openManualGiftCard|Linking\.|openURL|topUp|recharge|checkout/i);
    }
    const settings = source('app/settings.tsx');
    expect(settings).toContain('billing: BillingSettingsScreen');
    expect(settings).toMatch(/\{!openMo \? \(\s*<ActionInfoRow[^]*?onPress=\{openManualGiftCard\}/);
  });
});
