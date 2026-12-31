import { createHash, randomBytes } from 'node:crypto';
import { OPENMO_ORIGIN } from '../shared/openmo.js';
import type { OpenMoModelAccess as ModelAccess } from './maker-host/openmo-model-access.js';
import {
  OPENMO_ACCOUNT_ROUTES,
  openMoProfile,
  parseOpenMoBillingCatalog,
  type OpenMoAuthorization,
  type OpenMoBrowserAction,
  type OpenMoBrowserResult,
  type OpenMoProfile,
} from '../shared/openmoAccount.js';

type Route = 'start' | 'exchange' | 'me' | 'logout';
interface Ports {
  fetch: typeof fetch;
  open: (url: string) => Promise<void>;
  focus: () => void;
  read: () => string | null;
  write: (token: string | null) => void;
  relayAccess?: (accountId: string, token: string) => void;
  onBalance?: (update: (userId: string, remaining: number) => void) => void;
  models?: (access: ModelAccess | null) => Promise<{ modelCount: number } | null>;
}
interface Pending {
  id: string;
  verifier: string;
  info: Required<Omit<OpenMoAuthorization, 'copied'>>;
  busy: boolean;
  installing?: boolean;
}

const tokenPattern = /^omd_[a-zA-Z0-9_-]{43}$/;
const modelTokenPattern = /^omk\.[a-zA-Z0-9_-]{43}$/;

function modelAccess(value: unknown, userId: string, saved?: ModelAccess): ModelAccess | null {
  if (!value || typeof value !== 'object' || typeof userId !== 'string' || !/^[1-9]\d{0,19}$/.test(userId)) return null;
  const { id, name, group_id, group_name, platform, token } = value as Record<string, unknown>;
  if (typeof id !== 'number' || !Number.isSafeInteger(id) || id < 1 ||
      typeof group_id !== 'number' || !Number.isSafeInteger(group_id) || group_id < 1 ||
      typeof name !== 'string' || typeof group_name !== 'string' ||
      (platform !== 'openai' && platform !== 'anthropic')) return null;
  if (saved && (saved.id !== id || saved.group_id !== group_id || saved.platform !== platform || saved.userId !== userId)) return null;
  const credential = saved ? saved.token : token;
  if (typeof credential !== 'string' || !modelTokenPattern.test(credential)) return null;
  return { id, name: name.slice(0, 96), group_id, group_name: group_name.slice(0, 96), platform, userId, token: credential };
}

function decodeSession(value: string | null): { token: string; model?: ModelAccess } | null {
  if (!value) return null;
  if (tokenPattern.test(value)) return { token: value };
  const saved = JSON.parse(value);
  if (typeof saved?.token !== 'string' || !tokenPattern.test(saved.token)) return null;
  return { token: saved.token, model: modelAccess(saved.model, saved.model?.userId) ?? undefined };
}

const accountLinks = {
  'manage-keys': OPENMO_ACCOUNT_ROUTES.keys,
  'manage-dashboard': OPENMO_ACCOUNT_ROUTES.dashboard,
  'view-usage': OPENMO_ACCOUNT_ROUTES.usage,
  'open-recharge': OPENMO_ACCOUNT_ROUTES.recharge,
  'open-subscription': OPENMO_ACCOUNT_ROUTES.subscriptions,
};

export function createOpenMoAuthorization(ports: Ports) {
  let pending: Pending | undefined;
  let epoch = 0;
  let working = false;
  let latestBalance: { userId: string; remaining: number } | undefined;
  ports.onBalance?.((userId, remaining) => { latestBalance = { userId, remaining }; });

  async function post(route: Route, body: Record<string, string | boolean>, token?: string) {
    const response = await ports.fetch(OPENMO_ORIGIN + '/api/v1/auth/desktop/' + route, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        ...(token ? { Authorization: 'Bearer ' + token } : {}),
      },
      body: JSON.stringify(body),
      credentials: 'omit', redirect: 'error', cache: 'no-store',
      signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) return { code: response.status, data: null };
    const result: unknown = await response.json();
    if (result && typeof result === 'object' && 'code' in result && result.code === 0 &&
        'data' in result && result.data && typeof result.data === 'object') {
      return { code: 200, data: result.data as Record<string, unknown> };
    }
    return { code: 502, data: null };
  }

  async function revoke(token: string) {
    await post('logout', {}, token).catch(() => undefined);
  }

  async function applyModels(profile: OpenMoProfile, model: ModelAccess | null) {
    const result = await ports.models?.(model).catch(() => null);
    if (model) {
      profile.models = {
        name: model.name, group: model.group_name, platform: model.platform, count: result?.modelCount ?? 0,
      };
    }
  }

  async function exchange(flow: Pending): Promise<OpenMoBrowserResult> {
    if (flow.busy) return flow.info;
    flow.busy = true;
    try {
      const { data, code } = await post('exchange', { request_id: flow.id, verifier: flow.verifier });
      const token = typeof data?.token === 'string' && tokenPattern.test(data.token) ? data.token : null;
      if (pending !== flow || Date.now() >= flow.info.expiresAt) {
        if (token) void revoke(token);
        return { status: pending === flow ? 'expired' : 'cancelled' };
      }
      if (code === 429 || code >= 500 || data?.status === 'pending') return flow.info;
      if (data?.status === 'denied' || data?.status === 'expired') {
        pending = undefined;
        return { status: data.status };
      }
      const profile = openMoProfile(data?.user);
      if (!profile || !token || data?.status !== 'approved') {
        pending = undefined;
        if (token) void revoke(token);
        return { status: 'error' };
      }
      const model = modelAccess(data.model_access, profile.id);
      try {
        const previous = decodeSession(ports.read());
        flow.installing = true;
        await applyModels(profile, model);
        if (pending !== flow) {
          void revoke(token);
          return { status: 'cancelled' };
        }
        pending = undefined;
        ports.write(model ? JSON.stringify({ token, model }) : token);
        ports.relayAccess?.(profile.id, token);
        if (previous && previous.token !== token) void revoke(previous.token);
      } catch {
        pending = undefined;
        void ports.models?.(null).catch(() => undefined);
        void revoke(token);
        return { status: 'error' };
      }
      ports.focus();
      return { status: 'connected', profile };
    } catch {
      return pending === flow ? flow.info : { status: 'cancelled' };
    } finally {
      flow.busy = false;
    }
  }

  async function getPublic(pathname: string) {
    const response = await ports.fetch(OPENMO_ORIGIN + pathname, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      credentials: 'omit',
      redirect: 'error',
      cache: 'no-store',
      signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) return null;
    const result: unknown = await response.json();
    if (result && typeof result === 'object' && 'code' in result && result.code === 0 &&
        'data' in result && result.data && typeof result.data === 'object') {
      return result.data as Record<string, unknown>;
    }
    return null;
  }

  let cachedSubscriptionUrl: string | null = null;

  return async function handle(action: OpenMoBrowserAction): Promise<OpenMoBrowserResult> {
    if (action === 'billing-catalog') {
      try {
        const [settingsData, groupsData] = await Promise.all([
          getPublic('/api/v1/settings/public').catch(() => null),
          getPublic('/api/v1/public/groups').catch(() => null),
        ]);
        if (!settingsData && !groupsData) return { status: 'unavailable' };
        const catalog = parseOpenMoBillingCatalog(settingsData, groupsData);
        cachedSubscriptionUrl = catalog.subscriptionUrl;
        return { status: 'billing-catalog', catalog };
      } catch {
        return { status: 'unavailable' };
      }
    }
    if (action === 'open-subscription') {
      try {
        await ports.open(cachedSubscriptionUrl ?? OPENMO_ORIGIN + OPENMO_ACCOUNT_ROUTES.subscriptions);
        return { status: 'cancelled' };
      } catch {
        return { status: 'unavailable' };
      }
    }
    if (Object.hasOwn(accountLinks, action)) {
      try {
        await ports.open(OPENMO_ORIGIN + accountLinks[action as keyof typeof accountLinks]);
        return { status: 'cancelled' };
      } catch {
        return { status: 'unavailable' };
      }
    }
    if (action === 'cancel') {
      if (pending?.installing) void ports.models?.(null).catch(() => undefined);
      epoch++;
      working = false;
      pending = undefined;
      return { status: 'cancelled' };
    }
    if (action === 'poll' || action === 'open') {
      if (!pending || pending.info.expiresAt <= Date.now()) {
        if (pending?.installing) void ports.models?.(null).catch(() => undefined);
        pending = undefined;
        return { status: 'expired' };
      }
      if (action === 'poll') return exchange(pending);
      const flow = pending;
      await ports.open(flow.info.url).catch(() => undefined);
      return flow.info;
    }
    if ((working || pending) && action === 'profile') return { status: 'cancelled' };
    if (pending?.installing) void ports.models?.(null).catch(() => undefined);
    const generation = ++epoch;
    working = true;
    pending = undefined;
    try {
      if (action === 'start') {
        const verifier = randomBytes(32).toString('base64url');
        const challenge = createHash('sha256').update(verifier, 'ascii').digest('base64url');
        const started = Date.now();
        const { data } = await post('start', { challenge, model_access: true });
        if (generation !== epoch) return { status: 'cancelled' };
        if (!data || typeof data.request_id !== 'string' || !/^[a-zA-Z0-9_-]{43}$/.test(data.request_id)
            || typeof data.user_code !== 'string' || !/^[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(data.user_code)
            || typeof data.expires_in !== 'number' || !Number.isInteger(data.expires_in) || data.expires_in < 1) {
          return { status: 'unavailable' };
        }
        const url = new URL('/desktop/authorize', OPENMO_ORIGIN);
        url.searchParams.set('request_id', data.request_id);
        pending = {
          id: data.request_id, verifier, busy: false,
          info: { status: 'pending', url: url.href, userCode: data.user_code, expiresAt: started + Math.min(300, data.expires_in) * 1000 },
        };
        return pending.info;
      }
      if (action === 'disconnect') {
        latestBalance = undefined;
        void ports.models?.(null).catch(() => undefined);
        let saved: ReturnType<typeof decodeSession> = null;
        try { saved = decodeSession(ports.read()); } catch { saved = null; }
        ports.write(null);
        if (saved) await revoke(saved.token);
        return { status: 'signed-out' };
      }
      const saved = decodeSession(ports.read());
      if (!saved) {
        latestBalance = undefined;
        await ports.models?.(null);
        return { status: 'signed-out' };
      }
      const beforeRefresh = latestBalance;
      const { code, data } = await post('me', {}, saved.token);
      if (generation !== epoch) return { status: 'cancelled' };
      if (code === 401) {
        latestBalance = undefined;
        void ports.models?.(null).catch(() => undefined);
        ports.write(null);
        return { status: 'signed-out' };
      }
      const profile = openMoProfile(data);
      if (!profile) return { status: 'unavailable' };
      const model = saved.model ? modelAccess(data?.model_access, profile.id, saved.model) : null;
      await applyModels(profile, model);
      if (generation !== epoch) return { status: 'cancelled' };
      if (latestBalance && latestBalance !== beforeRefresh && latestBalance.userId === profile.id) {
        profile.balance = latestBalance.remaining;
      }
      if (saved.model && !model) ports.write(saved.token);
      ports.relayAccess?.(profile.id, saved.token);
      return { status: 'connected', profile };
    } catch {
      return { status: 'unavailable' };
    } finally {
      if (generation === epoch) working = false;
    }
  };
}
