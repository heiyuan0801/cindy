import { OPENMO_ORIGIN } from './openmo.js';

export const OPENMO_ACCOUNT_ROUTES = {
  login: '/login',
  restore: '/dashboard',
  keys: '/keys',
  dashboard: '/dashboard',
  usage: '/usage',
  recharge: '/desktop/recharge',
  logout: '/dashboard',
} as const;

export type OpenMoAccountAction = keyof typeof OPENMO_ACCOUNT_ROUTES;

export interface OpenMoProfile {
  id: string;
  email: string;
  name: string;
  balance: number | null;
  models?: {
    name: string;
    group: string;
    platform: 'openai' | 'anthropic';
    count: number;
  };
}

export type OpenMoAccountResult =
  | { status: 'connected'; profile: OpenMoProfile; desktopSession?: boolean }
  | { status: 'signed-out' | 'cancelled' | 'unavailable' };

export function isOpenMoAccountAction(value: unknown): value is OpenMoAccountAction {
  return typeof value === 'string' && Object.hasOwn(OPENMO_ACCOUNT_ROUTES, value);
}

export function openMoNavigationAllowed(value: string): boolean {
  try {
    const url = new URL(value);
    if (url.username || url.password) return false;
    return url.origin === OPENMO_ORIGIN && url.protocol === 'https:'
      || ['https://accounts.google.com', 'https://github.com'].includes(url.origin) && url.protocol === 'https:';
  } catch {
    return false;
  }
}

export function openMoProfile(value: unknown): OpenMoProfile | null {
  if (!value || typeof value !== 'object') return null;
  const v = value as Record<string, unknown>;
  const id = (typeof v.id === 'number' && Number.isSafeInteger(v.id)) || typeof v.id === 'string' ? String(v.id) : '';
  if (!/^[1-9]\d{0,19}$/.test(id)) return null;
  const email = typeof v.email === 'string' ? v.email.trim().slice(0, 254) : '';
  const name = typeof v.username === 'string' ? v.username.trim().slice(0, 80) : '';
  if (!(email || name)) return null;
  return { id, email, name: name || email, balance: typeof v.balance === 'number' && Number.isFinite(v.balance) ? v.balance : null };
}

export interface OpenMoAuthorization {
  status: 'starting' | 'pending' | 'denied' | 'expired' | 'unavailable' | 'error';
  url?: string;
  userCode?: string;
  copied?: boolean;
  expiresAt?: number;
}

export const OPENMO_BROWSER_ACTIONS = [
  'start', 'open', 'poll', 'cancel', 'profile', 'disconnect', 'manage-keys', 'manage-dashboard',
  'view-usage', 'open-recharge',
] as const;

export type OpenMoBrowserAction = typeof OPENMO_BROWSER_ACTIONS[number];
export type OpenMoBrowserResult = OpenMoAccountResult | OpenMoAuthorization;

export function isOpenMoBrowserAction(value: unknown): value is OpenMoBrowserAction {
  return OPENMO_BROWSER_ACTIONS.some(action => action === value);
}
