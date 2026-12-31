import {
  billingFailure, fetchOpenMoBillingRecords, fetchOpenMoBillingSummary,
  type BillingDays, type BillingFetch, type BillingItem, type BillingSummary,
} from '@/api/openmoBilling';
import {
  getMobileAuthOwner, isMobileAuthOwnerCurrent, subscribeMobileAuthOwner, type MobileAuthOwnerGeneration,
} from '@/auth/authOwnerGeneration';

interface Snapshot {
  summary: BillingSummary | null;
  state: 'idle' | 'ready' | 'failed' | 'unauthorized' | 'unsupported';
  pending: 'summary' | 'refresh' | 'more' | null;
  items: BillingItem[];
  page: number;
  days: BillingDays;
  more: boolean;
  retryMore?: boolean;
}

const empty: Snapshot = { state: 'idle', pending: null, summary: null, items: [], page: 0, days: 30, more: false };

export class OpenMoBillingStore {
  private readonly listeners = new Set<() => void>();
  private value = empty;
  private active?: AbortController;
  private unsubscribe?: () => void;

  snapshot = () => this.value;

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    this.unsubscribe ??= subscribeMobileAuthOwner(() => this.clear());
    return () => {
      this.listeners.delete(listener);
      if (!this.listeners.size) {
        this.unsubscribe?.();
        this.unsubscribe = undefined;
        this.clear();
      }
    };
  };

  private set(value: Snapshot) {
    this.value = value;
    for (const listener of this.listeners) listener();
  }

  private clear() {
    this.active?.abort();
    this.active = undefined;
    this.set(empty);
  }

  async load(owner: MobileAuthOwnerGeneration, fetch: BillingFetch, action: 'summary' | 'refresh' | 'more', days = this.value.days) {
    if (!owner.accountId || owner.switching || !isMobileAuthOwnerCurrent(owner) || !this.listeners.size) return;
    const last = this.value;
    if (action === 'more' && (!last.more || last.pending || last.days !== days)) return;
    if (action === 'summary' && last.pending) return;
    this.active?.abort();
    const controller = new AbortController();
    this.active = controller;
    const { signal } = controller;
    const current = () => !signal.aborted && this.active === controller && isMobileAuthOwnerCurrent(owner);
    const start = last.days === days ? last : { ...empty, days, summary: last.summary };
    this.set({ ...start, pending: action });
    try {
      if (action === 'summary') {
        const summary = await fetchOpenMoBillingSummary(fetch, signal);
        if (current()) this.set({ ...start, pending: null, summary: { ...summary,
          todayCost: start.summary?.todayCost ?? null, todayRequests: start.summary?.todayRequests ?? null },
          state: start.state === 'unauthorized' ? 'idle' : start.state });
        return;
      }
      const page = action === 'more' ? start.page + 1 : 1;
      const result = await fetchOpenMoBillingRecords(fetch, days, page, signal);
      if (!current()) return;
      if (result.status === 'unsupported') {
        let summary = null;
        try {
          summary = await fetchOpenMoBillingSummary(fetch, signal);
        } catch (error) {
          if (billingFailure(error) === 'unauthorized') throw error;
        }
        if (current()) this.set({ ...empty, days, summary, state: 'unsupported' });
        return;
      }
      const previous = page === 1 ? [] : start.items;
      const seen = new Set(previous.map(row => row.id));
      this.set({ days, page, items: [...previous, ...result.items.filter(row => !seen.has(row.id))],
        summary: result.summary, more: result.hasMore, state: 'ready', pending: null });
    } catch (error) {
      if (!current()) return;
      const state = billingFailure(error);
      if (state === 'unauthorized') this.set({ ...empty, days, state });
      else if (action === 'summary' && start.page) this.set(start);
      else this.set({ ...start, state, pending: null, retryMore: action === 'more' });
    } finally {
      if (current()) this.active = undefined;
    }
  }
}

export const openMoBillingStore = new OpenMoBillingStore();
export function currentBillingOwner(userId: string | undefined, generation: number) {
  const owner = getMobileAuthOwner();
  return userId && owner.accountId === userId && owner.generation === generation && !owner.switching ? owner : null;
}
