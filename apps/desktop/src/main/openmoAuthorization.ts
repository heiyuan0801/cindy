import { createHash, randomBytes } from 'node:crypto';
import { OPENMO_ORIGIN } from '../shared/openmo.js';
import {
  openMoProfile, type OpenMoAuthorization, type OpenMoBrowserAction, type OpenMoBrowserResult,
} from '../shared/openmoAccount.js';

type Route = 'start' | 'exchange' | 'me' | 'logout';
interface Ports {
  fetch: typeof fetch;
  open: (url: string) => Promise<void>;
  focus: () => void;
  read: () => string | null;
  write: (token: string | null) => void;
}
interface Pending {
  id: string;
  verifier: string;
  info: Required<Omit<OpenMoAuthorization, 'copied'>>;
  busy: boolean;
}

const tokenPattern = /^omd_[a-zA-Z0-9_-]{43}$/;

export function createOpenMoAuthorization(ports: Ports) {
  let pending: Pending | undefined;
  let epoch = 0;
  let working = false;

  async function post(route: Route, body: Record<string, string>, token?: string) {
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
      pending = undefined;
      if (data?.status === 'denied' || data?.status === 'expired') return { status: data.status };
      const profile = openMoProfile(data?.user);
      if (!profile || !token || data?.status !== 'approved') {
        if (token) void revoke(token);
        return { status: 'error' };
      }
      try {
        ports.write(token);
      } catch {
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

  return async function handle(action: OpenMoBrowserAction): Promise<OpenMoBrowserResult> {
    if (action === 'cancel') {
      epoch++;
      working = false;
      pending = undefined;
      return { status: 'cancelled' };
    }
    if (action === 'poll' || action === 'open') {
      if (!pending || pending.info.expiresAt <= Date.now()) {
        pending = undefined;
        return { status: 'expired' };
      }
      if (action === 'poll') return exchange(pending);
      const flow = pending;
      await ports.open(flow.info.url).catch(() => undefined);
      return flow.info;
    }
    if (working && action !== 'start') return { status: 'cancelled' };
    const generation = ++epoch;
    working = true;
    pending = undefined;
    try {
      if (action === 'start') {
        const verifier = randomBytes(32).toString('base64url');
        const challenge = createHash('sha256').update(verifier, 'ascii').digest('base64url');
        const started = Date.now();
        const { data } = await post('start', { challenge });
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
      if (action === 'manage-keys' || action === 'manage-dashboard') {
        await ports.open(OPENMO_ORIGIN + (action === 'manage-keys' ? '/keys' : '/dashboard'));
        return { status: 'cancelled' };
      }
      const token = ports.read();
      if (action === 'disconnect') {
        ports.write(null);
        if (token) await revoke(token);
        return { status: 'signed-out' };
      }
      if (!token) return { status: 'signed-out' };
      const { code, data } = await post('me', {}, token);
      if (generation !== epoch) return { status: 'cancelled' };
      if (code === 401) {
        ports.write(null);
        return { status: 'signed-out' };
      }
      const profile = openMoProfile(data);
      return profile ? { status: 'connected', profile } : { status: 'unavailable' };
    } catch {
      return { status: 'unavailable' };
    } finally {
      if (generation === epoch) working = false;
    }
  };
}
