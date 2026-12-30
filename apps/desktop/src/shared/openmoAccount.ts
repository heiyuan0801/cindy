import { OPENMO_ORIGIN } from './openmo.js';

export const OPENMO_ACCOUNT_ROUTES = {
  login: '/login',
  restore: '/dashboard',
  keys: '/keys',
  dashboard: '/dashboard',
  usage: '/usage',
  recharge: '/desktop/recharge',
  subscriptions: '/subscriptions',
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

export interface OpenMoBillingModel {
  name: string;
  platform: string;
  billingMode: 'token' | 'per_request';
  inputPerMillion: number | null;
  outputPerMillion: number | null;
  perRequestPrice: number | null;
}

export interface OpenMoBillingGroup {
  id: number;
  name: string;
  description: string;
  platform: string;
  subscriptionType: 'standard' | 'subscription';
  rateMultiplier: number;
  peakRateEnabled: boolean;
  peakRateMultiplier: number | null;
  models: OpenMoBillingModel[];
}

export interface OpenMoBillingCatalog {
  paymentEnabled: boolean;
  balanceRechargeEnabled: boolean;
  subscriptionPurchaseEnabled: boolean;
  subscriptionUrl: string | null;
  promoCodeEnabled: boolean;
  groups: OpenMoBillingGroup[];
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

export function openMoSafeWebsiteUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  try {
    const url = trimmed.startsWith('/') ? new URL(trimmed, OPENMO_ORIGIN) : new URL(trimmed);
    if (url.username || url.password || url.protocol !== 'https:' || url.origin !== OPENMO_ORIGIN) return null;
    return url.href;
  } catch {
    return null;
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

function finiteNonNegative(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
}

function finitePositive(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null;
}

function roundPrice(value: number): number {
  return Math.round(value * 10000) / 10000;
}

function parseBillingModel(value: unknown): OpenMoBillingModel | null {
  if (!value || typeof value !== 'object') return null;
  const m = value as Record<string, unknown>;
  const name = typeof m.name === 'string' ? m.name.trim().slice(0, 96) : '';
  if (!name) return null;
  const platform = typeof m.platform === 'string' ? m.platform.trim().slice(0, 40) : '';
  const pricing = m.pricing && typeof m.pricing === 'object' ? (m.pricing as Record<string, unknown>) : {};
  const billingMode = pricing.billing_mode === 'per_request' ? 'per_request' : 'token';
  const inputRaw = finiteNonNegative(pricing.input_price);
  const outputRaw = finiteNonNegative(pricing.output_price);
  const perRequestPrice = finiteNonNegative(pricing.per_request_price);
  return {
    name,
    platform,
    billingMode,
    inputPerMillion: inputRaw != null ? roundPrice(inputRaw * 1_000_000) : null,
    outputPerMillion: outputRaw != null ? roundPrice(outputRaw * 1_000_000) : null,
    perRequestPrice: perRequestPrice != null ? roundPrice(perRequestPrice) : null,
  };
}

function parseBillingGroup(value: unknown): OpenMoBillingGroup | null {
  if (!value || typeof value !== 'object') return null;
  const g = value as Record<string, unknown>;
  if (typeof g.id !== 'number' || !Number.isSafeInteger(g.id) || g.id < 1) return null;
  const name = typeof g.name === 'string' ? g.name.trim().slice(0, 96) : '';
  if (!name) return null;
  const description = typeof g.description === 'string' ? g.description.trim().slice(0, 300) : '';
  const platform = typeof g.platform === 'string' ? g.platform.trim().slice(0, 40) : '';
  const subscriptionType = g.subscription_type === 'subscription' ? 'subscription' : 'standard';
  const rateMultiplier = finitePositive(g.rate_multiplier) ?? 1;
  const peakRateEnabled = g.peak_rate_enabled === true;
  const peakRateMultiplier = peakRateEnabled ? finitePositive(g.peak_rate_multiplier) : null;
  const rawModels = Array.isArray(g.models) ? g.models.slice(0, 64) : [];
  const models = rawModels.map(parseBillingModel).filter((item): item is OpenMoBillingModel => item !== null);
  return {
    id: g.id,
    name,
    description,
    platform,
    subscriptionType,
    rateMultiplier,
    peakRateEnabled,
    peakRateMultiplier,
    models,
  };
}

export function parseOpenMoBillingCatalog(settingsData: unknown, groupsData: unknown): OpenMoBillingCatalog {
  const s = settingsData && typeof settingsData === 'object' ? (settingsData as Record<string, unknown>) : {};
  const g = groupsData && typeof groupsData === 'object' ? (groupsData as Record<string, unknown>) : {};
  const paymentEnabled = s.payment_enabled === true;
  const balanceRechargeEnabled = paymentEnabled && s.payment_balance_disabled !== true;
  const subscriptionPurchaseEnabled = s.purchase_subscription_enabled === true;
  const subscriptionUrl = openMoSafeWebsiteUrl(s.purchase_subscription_url);
  const promoCodeEnabled = s.promo_code_enabled === true;
  const rawGroups = Array.isArray(g.groups) ? g.groups.slice(0, 64) : [];
  const groups = rawGroups.map(parseBillingGroup).filter((item): item is OpenMoBillingGroup => item !== null);
  return {
    paymentEnabled,
    balanceRechargeEnabled,
    subscriptionPurchaseEnabled,
    subscriptionUrl,
    promoCodeEnabled,
    groups,
  };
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
  'view-usage', 'open-recharge', 'open-subscription', 'billing-catalog',
] as const;

export type OpenMoBrowserAction = typeof OPENMO_BROWSER_ACTIONS[number];
export type OpenMoBrowserResult =
  | OpenMoAccountResult
  | OpenMoAuthorization
  | { status: 'billing-catalog'; catalog: OpenMoBillingCatalog };

export function isOpenMoBrowserAction(value: unknown): value is OpenMoBrowserAction {
  return OPENMO_BROWSER_ACTIONS.some(action => action === value);
}
