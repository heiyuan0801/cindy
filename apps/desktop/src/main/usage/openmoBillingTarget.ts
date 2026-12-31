import { createHash } from 'node:crypto';
import type { OpenMoAgent, OpenMoBillingScope } from '../../shared/openmoBilling.js';
import { OPENMO_ORIGIN } from '../../shared/openmo.js';

type Connection = {
  providerId: string;
  source: string;
  upstream: string;
  authStrategy: string;
  account?: { userId: string; keyId: number; token: string; upstream: string; signal: AbortSignal };
  readKey(): string | null;
};

export interface OpenMoBillingTarget {
  scope: OpenMoBillingScope;
  credential: string;
  upstream: string;
  signal?: AbortSignal;
}

export function openMoOrigin(value: string): string | null {
  try {
    const url = new URL(value);
    return !url.username && !url.password && (url.origin === OPENMO_ORIGIN ||
      (url.hostname === '127.0.0.1' && url.protocol === 'http:' && url.port)) ? url.origin : null;
  } catch {
    return null;
  }
}

function fingerprint(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

export function resolveOpenMoTarget(agent: OpenMoAgent, connection: Connection): OpenMoBillingTarget | null {
  const { providerId, source, upstream, account, authStrategy } = connection;
  if (!providerId || providerId === 'xd' || source !== 'user' || authStrategy !== 'api-key-header') return null;
  const origin = openMoOrigin(upstream);
  if (!origin) return null;
  if (providerId.startsWith('openmo-account-')) {
    if (!account || account.signal.aborted || !origin.startsWith('http://127.0.0.1:') ||
        origin !== openMoOrigin(account.upstream)) return null;
    const scopeKey = fingerprint('authorized:' + account.userId + ':' + account.keyId);
    return { scope: { agent, providerId, scopeKey, authMode: 'openmo-authorized' },
      credential: account.token, upstream: origin, signal: account.signal };
  }
  if (origin !== OPENMO_ORIGIN) return null;
  const credential = connection.readKey()?.trim();
  if (!credential || credential.startsWith('omk.')) return null;
  const scopeKey = fingerprint('apikey:' + providerId + ':' + fingerprint(credential).slice(0, 16));
  return { scope: { agent, providerId, scopeKey, authMode: 'openmo-api-key' }, credential, upstream: origin };
}

export type ResolveBillingTarget = (providerId: string, agent: OpenMoAgent) => OpenMoBillingTarget | null;

let resolve: ResolveBillingTarget = () => null;

export function bindOpenMoBillingTarget(resolver: ResolveBillingTarget): void {
  resolve = resolver;
}

export function openMoTarget(providerId: string | null | undefined, agent: OpenMoAgent): OpenMoBillingTarget | null {
  try {
    return providerId ? resolve(providerId, agent) : null;
  } catch {
    return null;
  }
}
