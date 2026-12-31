import { createHash } from 'node:crypto';
import { buildUserProvider, type CustomProviderConfig } from '@cindy/model-providers';
import { OPENMO_ORIGIN, withOpenMoPresets } from '../../shared/openmo.js';
import { setOpenMoAccountProvider } from './active-catalog.js';
import { openOpenMoModelRelay } from './openmo-model-relay.js';
import { beginProviderRouteMutation } from './provider-route.js';

export interface OpenMoModelAccess {
  userId: string;
  id: number;
  name: string;
  group_id: number;
  group_name: string;
  platform: 'openai' | 'anthropic';
  token: string;
}

type ModelConnection = { providerId: string; modelCount: number };
interface Session {
  id: string;
  userId: string;
  keyId: number;
  token: string;
  lifetime: AbortController;
  loading: Promise<ModelConnection | null>;
  local?: { config: CustomProviderConfig; key: string };
}

let session: Session | undefined;

export function readOpenMoBillingAccount(providerId: string, agent: 'pi' | 'codex' | 'claude-code') {
  if (!session?.local || session.id !== providerId) return;
  const upstream = session.local.config.runtimes[agent]?.baseUrl;
  if (!upstream) return;
  return { userId: session.userId, keyId: session.keyId, token: session.token, upstream, signal: session.lifetime.signal };
}

export function readOpenMoRuntimeKey(providerId: string, agent: string): string | null {
  const local = session?.local;
  return local && local.config.id === providerId && Object.hasOwn(local.config.runtimes, agent) ? local.key : null;
}

export function withOpenMoRuntimeConfig(configs: CustomProviderConfig[]): CustomProviderConfig[] {
  const config = session?.local?.config;
  return config ? [...configs.filter(entry => entry.id !== config.id), config] : configs;
}

function publish(id: string, config?: CustomProviderConfig) {
  const provider = config ? buildUserProvider(config, { publishedPresets: withOpenMoPresets() }) : null;
  const change = beginProviderRouteMutation(id);
  change.commit();
  change();
  setOpenMoAccountProvider(provider);
}

function disconnect(current: Session) {
  if (session !== current) return;
  session = undefined;
  current.lifetime.abort();
  if (current.local) publish(current.id);
}

function modelIds(payload: unknown): string[] {
  if (!payload || typeof payload !== 'object' || !('data' in payload) || !Array.isArray(payload.data)) return [];
  const ids = new Set<string>();
  for (const item of payload.data) {
    const id: unknown = item?.id;
    if (typeof id === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9._:/@+[\]-]{0,255}$/.test(id)) ids.add(id);
  }
  return [...ids];
}

async function connect(current: Session, access: OpenMoModelAccess): Promise<ModelConnection | null> {
  const lifetime = current.lifetime.signal;
  try {
    const response = await fetch(OPENMO_ORIGIN + '/v1/models', {
      headers: { Authorization: 'Bearer ' + current.token, Accept: 'application/json' },
      redirect: 'error', credentials: 'omit', cache: 'no-store',
      signal: AbortSignal.any([lifetime, AbortSignal.timeout(10_000)]),
    });
    if (!response.ok) {
      void response.body?.cancel().catch(() => undefined);
      return null;
    }
    const ids = modelIds(await response.json());
    if (lifetime.aborted || ids.length === 0) return null;
    const relay = await openOpenMoModelRelay(access.platform, current.token, lifetime, () => disconnect(current));
    if (!relay || lifetime.aborted) return null;
    const openai = access.platform === 'openai';
    const api = openai ? 'openai-responses' as const : 'anthropic-messages' as const;
    const runtime = {
      baseUrl: relay.baseUrl + (openai ? '/v1' : ''),
      wireProtocol: api,
      models: ids.map(id => ({ id, name: id, api, defaultEnabled: true })),
    };
    const config: CustomProviderConfig = {
      id: current.id,
      name: 'OpenMo · ' + (access.group_name.trim() || access.name.trim() || access.platform),
      auth: { method: 'apiKey' },
      runtimes: { 'claude-code': runtime, pi: runtime, ...(openai ? { codex: runtime } : {}) },
    };
    current.local = { config, key: relay.key };
    publish(current.id, config);
    return { providerId: current.id, modelCount: ids.length };
  } catch {
    return null;
  }
}

export async function setOpenMoModelAccess(access: OpenMoModelAccess | null): Promise<ModelConnection | null> {
  if (!access || !access.userId || !Number.isSafeInteger(access.id) || access.id < 1 ||
      !Number.isSafeInteger(access.group_id) || access.group_id < 1 ||
      (access.platform !== 'openai' && access.platform !== 'anthropic') ||
      !/^omk\.[a-zA-Z0-9_-]{43}$/.test(access.token)) {
    if (session) disconnect(session);
    return null;
  }
  const binding = JSON.stringify([access.userId, access.id, access.group_id, access.platform]);
  const id = 'openmo-account-' + createHash('sha256').update(binding).digest('hex').slice(0, 24);
  if (session?.id === id && session.token === access.token) return session.loading;
  if (session) disconnect(session);
  const current: Session = {
    id, userId: access.userId, keyId: access.id, token: access.token, lifetime: new AbortController(),
    loading: Promise.resolve(null),
  };
  session = current;
  current.loading = connect(current, access).then(result => {
    if (!result) disconnect(current);
    return session === current ? result : null;
  });
  return current.loading;
}
