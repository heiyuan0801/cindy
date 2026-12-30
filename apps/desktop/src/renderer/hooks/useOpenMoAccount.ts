import { useEffect, useSyncExternalStore } from 'react';
import type {
  OpenMoAccountAction,
  OpenMoAccountResult,
  OpenMoAuthorization,
  OpenMoBillingCatalog,
  OpenMoBrowserResult,
  OpenMoProfile,
} from '../../shared/openmoAccount';

const marker = 'openmo.website.connected';
const listeners = new Set<() => void>();
interface State {
  profile: OpenMoProfile | null;
  busy: boolean;
  failed: boolean;
  authorization?: OpenMoAuthorization;
}
let snapshot: State = { profile: null, busy: false, failed: false };
let restored = false;
let generation = 0;
let complete: ((result: OpenMoAccountResult) => void) | undefined;
let pollTimer: ReturnType<typeof setTimeout> | undefined;
let manualLink = false;
let refreshing = false;

function update(next: State) {
  snapshot = next;
  for (const notify of listeners) notify();
}

function subscribe(notify: () => void) {
  listeners.add(notify);
  return () => { listeners.delete(notify); };
}

export function hasOpenMoAccountWindow(): boolean {
  return typeof window.electronAPI?.openMoAccount === 'function';
}

export function hasOpenMoBrowserLogin(): boolean {
  return typeof window.electronAPI?.openMoAuthorization === 'function';
}

function finish(result: OpenMoAccountResult) {
  clearTimeout(pollTimer);
  generation++;
  const resolve = complete;
  complete = undefined;
  update({ ...snapshot, authorization: undefined });
  resolve?.(result);
}

async function beginBrowserLogin() {
  const id = ++generation;
  clearTimeout(pollTimer);
  update({ ...snapshot, authorization: { status: 'starting' } });
  const request = window.electronAPI.openMoAuthorization!;
  const poll = async () => {
    if (id !== generation) return;
    const result: OpenMoBrowserResult = await request('poll').catch(() => ({ status: 'error' as const }));
    if (id !== generation) return;
    if (result.status === 'connected') {
      localStorage.setItem(marker, 'browser');
      return finish(result);
    }
    if (result.status !== 'pending') {
      const status = result.status === 'expired' || result.status === 'denied' ? result.status : 'error';
      update({ ...snapshot, authorization: { status } });
      return;
    }
    pollTimer = setTimeout(() => void poll(), 2500);
  };
  const result = await request('start').catch(() => ({ status: 'unavailable' as const }));
  if (id !== generation) return;
  if (result.status !== 'pending' || !result.url) {
    update({ ...snapshot, authorization: { status: 'unavailable' } });
    return;
  }
  let copied = false;
  if (manualLink) {
    try {
      await navigator.clipboard.writeText(result.url);
      copied = true;
    } catch {
      copied = false;
    }
  }
  if (id !== generation) return;
  update({ ...snapshot, authorization: { ...result, copied } });
  if (!manualLink) void request('open').catch(() => undefined);
  pollTimer = setTimeout(() => void poll(), 2000);
}

export const openMoDialogActions = {
  onOpen: () => { void window.electronAPI.openMoAuthorization?.('open').catch(() => undefined); },
  onRetry: () => { void beginBrowserLogin(); },
  onCancel: () => {
    void window.electronAPI.openMoAuthorization?.('cancel').catch(() => undefined);
    finish({ status: 'cancelled' });
  },
  onPassword: () => {
    clearTimeout(pollTimer);
    const id = ++generation;
    update({ ...snapshot, authorization: undefined });
    void window.electronAPI.openMoAuthorization?.('cancel').catch(() => undefined);
    void window.electronAPI.openMoAccount!('login').then(result => {
      if (id !== generation) return;
      if (result.status === 'connected') localStorage.setItem(marker, result.desktopSession ? 'browser' : '1');
      finish(result);
    }).catch(() => finish({ status: 'unavailable' }));
  },
};

export async function runOpenMoAccount(action: OpenMoAccountAction | 'link' | 'password'): Promise<OpenMoAccountResult['status']> {
  const request = window.electronAPI?.openMoAccount;
  if (!request || snapshot.busy) return 'cancelled';
  update({ ...snapshot, busy: true, failed: false });
  try {
    const browser = window.electronAPI.openMoAuthorization;
    let result: OpenMoBrowserResult;
    if (browser && (action === 'login' || action === 'link')) {
      manualLink = action === 'link';
      result = await new Promise<OpenMoAccountResult>(resolve => {
        complete = resolve;
        void beginBrowserLogin();
      });
    } else if (browser && action === 'subscriptions') {
      result = await browser('open-subscription');
    } else if (browser && action !== 'password' && action !== 'login' && action !== 'link' && localStorage.getItem(marker) === 'browser') {
      const command = {
        restore: 'profile', logout: 'disconnect', keys: 'manage-keys', dashboard: 'manage-dashboard',
        usage: 'view-usage', recharge: 'open-recharge', subscriptions: 'open-subscription',
      } as const;
      result = await browser(command[action]);
    } else {
      result = await request(action === 'password' || action === 'link' ? 'login' : action);
    }
    if (result.status === 'connected') {
      if (action === 'password' || !browser) localStorage.setItem(marker, result.desktopSession ? 'browser' : '1');
      update({ profile: result.profile, busy: false, failed: false });
    } else if (result.status === 'signed-out') {
      localStorage.removeItem(marker);
      update({ profile: null, busy: false, failed: false });
    } else {
      update({ ...snapshot, busy: false, failed: result.status === 'unavailable' });
    }
    if (result.status === 'connected' || result.status === 'cancelled' || result.status === 'signed-out') return result.status;
    return 'unavailable';
  } catch {
    update({ ...snapshot, busy: false, failed: true });
    return 'unavailable';
  }
}

export async function refreshOpenMoAccount() {
  const browser = window.electronAPI?.openMoAuthorization;
  if (!browser || localStorage.getItem(marker) !== 'browser' || refreshing || snapshot.busy) return;
  const before = snapshot;
  refreshing = true;
  try {
    const result = await browser('profile');
    if (before !== snapshot) return;
    if (result.status === 'connected') {
      update({ profile: result.profile, busy: false, failed: false });
    } else if (result.status === 'signed-out') {
      localStorage.removeItem(marker);
      update({ profile: null, busy: false, failed: false });
    } else if (result.status === 'unavailable') {
      update({ ...snapshot, failed: true });
    }
  } catch {
    if (before === snapshot) update({ ...snapshot, failed: true });
  } finally {
    refreshing = false;
  }
}

export function useOpenMoAccount() {
  const state = useSyncExternalStore(subscribe, () => snapshot);
  useEffect(() => {
    if (restored || !hasOpenMoAccountWindow() || window.electronAPI?.hostClientMode) return;
    restored = true;
    if (localStorage.getItem(marker) && !snapshot.profile) void runOpenMoAccount('restore');
  }, []);
  return state;
}

export function openMoBalance(profile: OpenMoProfile, locale: string) {
  return profile.balance == null ? '' :
    new Intl.NumberFormat(locale, { style: 'currency', currency: 'USD', maximumFractionDigits: 4 }).format(profile.balance);
}

export async function fetchOpenMoBillingCatalog(): Promise<OpenMoBillingCatalog | null> {
  const browser = window.electronAPI?.openMoAuthorization;
  if (!browser) return null;
  try {
    const result = await browser('billing-catalog');
    return result.status === 'billing-catalog' ? result.catalog : null;
  } catch {
    return null;
  }
}
