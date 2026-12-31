import { bindOpenMoBillingTarget, resolveOpenMoTarget } from '../../usage/openmoBillingTarget.js';
import { request } from 'node:http';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CustomProviderConfig } from '@cindy/model-providers';
import { getActiveCatalog, getActiveCustomProviderConfigs, setCustomProviderConfigs } from '../active-catalog.js';
import { deriveCodexCustomProviderRoutes } from '../codex-custom-provider-route.js';
import { buildPiNativeProvidersFromConfigs } from '../pi-native-catalog.js';
import { hasCustomProviderCredential } from '../provider-connection-state.js';
import { createProviderService } from '../provider-service.js';
import { getProviderRouteCredentialRevision, resolveProviderRouteById, setCustomProviderKeyReader } from '../provider-route.js';
import { readOpenMoBillingAccount, readOpenMoRuntimeKey, setOpenMoModelAccess, withOpenMoRuntimeConfig } from '../openmo-model-access.js';

const access = {
  userId: '1', id: 2, name: 'Test', group_id: 3, group_name: 'Standard',
  platform: 'openai' as const, token: 'omk.' + 'A'.repeat(43),
};
const upstream = vi.fn<typeof fetch>();
const localFetch = globalThis.fetch;
const models = () => Response.json({ data: [
  { id: 'gpt-5', route: { baseUrl: 'https://example.org' }, headers: { override: 'no' } },
  { id: 'gpt-5' }, { id: 'bad\nvalue' }, {}, { id: 'gpt-5-mini' },
] });
const custom: CustomProviderConfig = {
  id: 'manual-openmo', name: 'Manual', runtimes: {
    codex: { baseUrl: 'https://openmo.dev/v1', models: [{ id: 'gpt-5', name: 'GPT' }] },
  },
};

beforeEach(() => {
  vi.stubGlobal('fetch', upstream.mockReset().mockImplementation(async () => models()));
  setCustomProviderKeyReader(readOpenMoRuntimeKey);
});
afterEach(async () => {
  await setOpenMoModelAccess(null);
  setCustomProviderConfigs([]);
  setCustomProviderKeyReader(() => null);
  bindOpenMoBillingTarget(() => null);
  vi.unstubAllGlobals();
});

describe('OpenMo session models', () => {
  it('publishes only usable IDs and survives desktop catalog initialization alongside a hand-entered connection', async () => {
    const result = await setOpenMoModelAccess(access);
    expect(result?.modelCount).toBe(2);
    const id = result!.providerId;
    setCustomProviderConfigs([custom]);
    expect(getActiveCustomProviderConfigs()).toEqual([custom]);
    expect(withOpenMoRuntimeConfig([custom])).toHaveLength(2);
    const catalog = getActiveCatalog();
    const provider = catalog.providers.find(p => p.id === id)!;
    expect(provider.name).toBe('OpenMo · Standard');
    expect(provider.models.codex?.map(model => model.id)).toEqual(['gpt-5', 'gpt-5-mini']);
    const service = createProviderService({
      getCatalog: getActiveCatalog,
      connection: { xd: () => false, anthropic: () => false, openai: () => false, xai: () => false },
      customApiKeyConnected: p => hasCustomProviderCredential(p, readOpenMoRuntimeKey),
    });
    const picker = await service.listProviders({ picker: { scope: 'available' } });
    expect(picker.find(p => p.id === id)?.connected).toBe(true);
    const routes = deriveCodexCustomProviderRoutes(catalog);
    expect(routes.some(route => route.providerId === id)).toBe(false);
    const codex = await resolveProviderRouteById(id, 'codex', 'gpt-5');
    expect(codex?.apiKey).toBe(readOpenMoRuntimeKey(id, 'codex'));
    expect(codex?.routing.upstream).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/v1$/);
    expect(codex?.routing.supportsImageGeneration).not.toBe(true);
    const pi = buildPiNativeProvidersFromConfigs(withOpenMoRuntimeConfig([]), readOpenMoRuntimeKey, undefined, undefined, catalog);
    expect(pi.providers).toHaveLength(1);
    expect(JSON.stringify([picker, routes, pi, provider])).not.toContain(access.token);
    expect(JSON.stringify(picker)).not.toContain(readOpenMoRuntimeKey(id, 'pi'));
    expect(readOpenMoRuntimeKey(custom.id, 'codex')).toBeNull();
    const revision = getProviderRouteCredentialRevision(id);
    const logout = setOpenMoModelAccess(null);
    expect(getActiveCatalog().providers.some(p => p.id === id)).toBe(false);
    expect(readOpenMoRuntimeKey(id, 'codex')).toBeNull();
    expect(getProviderRouteCredentialRevision(id)).toBeGreaterThan(revision);
    expect(getActiveCatalog().providers.some(p => p.id === custom.id)).toBe(true);
    await logout;
  });

  it('discards late discovery, shares pending work, retries failures and isolates different accounts', async () => {
    let resolve!: (value: Response) => void;
    upstream.mockImplementationOnce(() => new Promise<Response>(done => { resolve = done; }));
    const pending = setOpenMoModelAccess(access);
    const same = setOpenMoModelAccess({ ...access });
    expect(upstream).toHaveBeenCalledTimes(1);
    const next = await setOpenMoModelAccess({ ...access, userId: '9' });
    resolve(models());
    expect(await pending).toBeNull();
    expect(await same).toBeNull();
    expect(await setOpenMoModelAccess({ ...access, userId: '9' })).toEqual(next);
    expect(upstream).toHaveBeenCalledTimes(2);
    upstream.mockResolvedValueOnce(new Response(null, { status: 503 }));
    expect(await setOpenMoModelAccess(access)).toBeNull();
    expect(readOpenMoRuntimeKey(next!.providerId, 'pi')).toBeNull();
    const first = await setOpenMoModelAccess(access);
    expect(first?.providerId).not.toBe(next?.providerId);
    expect(first?.modelCount).toBe(2);
  });

  it('refuses account tokens and empty or unavailable model lists without publishing a provider', async () => {
    expect(await setOpenMoModelAccess({ ...access, token: 'omd_' + 'A'.repeat(43) })).toBeNull();
    expect(upstream).not.toHaveBeenCalled();
    upstream.mockResolvedValueOnce(Response.json({ data: [] }));
    expect(await setOpenMoModelAccess(access)).toBeNull();
    upstream.mockRejectedValueOnce(new Error('offline'));
    expect(await setOpenMoModelAccess(access)).toBeNull();
    expect(withOpenMoRuntimeConfig([])).toEqual([]);
  });

  it('rejects forged loopback authority and aborts in-flight calls on logout', async () => {
    const result = await setOpenMoModelAccess(access);
    const route = await resolveProviderRouteById(result!.providerId, 'codex', 'gpt-5');
    const target = route!.routing.upstream + '/responses';
    const headers = { authorization: 'Bearer ' + route!.apiKey };
    const invalidHost = await new Promise<number | undefined>((resolve, reject) => {
      const req = request(target, { method: 'POST', headers: { ...headers, host: 'example.org' } }, response => {
        response.resume();
        resolve(response.statusCode);
      });
      req.on('error', reject);
      req.end();
    });
    expect(invalidHost).toBe(403);
    expect(upstream).toHaveBeenCalledTimes(1);
    let start!: (signal: AbortSignal) => void;
    const ready = new Promise<AbortSignal>(resolve => { start = resolve; });
    upstream.mockImplementationOnce(async (_url, init) => {
      const signal = init!.signal!;
      start(signal);
      return new Promise<Response>((_resolve, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason), { once: true });
      });
    });
    const response = localFetch(target, { method: 'POST', headers, body: '{}' }).catch(() => null);
    const signal = await ready;
    await setOpenMoModelAccess(null);
    expect(signal.aborted).toBe(true);
    expect(await response).toBeNull();
  });

  it.each(['openai', 'anthropic'] as const)('restricts %s relay targets, credentials and streaming responses', async platform => {
    const anthropic = platform === 'anthropic';
    const model = anthropic ? 'claude-sonnet-4' : 'gpt-5';
    upstream.mockResolvedValueOnce(Response.json({ data: [{ id: model }] }));
    const result = await setOpenMoModelAccess({ ...access, platform });
    expect(upstream).toHaveBeenCalledWith('https://openmo.dev/v1/models', expect.objectContaining({ redirect: 'error' }));
    const id = result!.providerId;
    const agent = anthropic ? 'claude-code' : 'codex';
    if (anthropic) expect(readOpenMoRuntimeKey(id, 'codex')).toBeNull();
    const route = await resolveProviderRouteById(id, agent, model);
    expect(route?.routing.upstream).toMatch(/^http:\/\/127\.0\.0\.1:\d+/);
    const origin = new URL(route!.routing.upstream!).origin;
    const catalog = getActiveCatalog();
    const provider = catalog.providers.find(p => p.id === id)!;
    bindOpenMoBillingTarget((providerId, kind) => resolveOpenMoTarget(kind, {
      providerId, source: provider.source, authStrategy: provider.routing[kind]!.authStrategy,
      upstream: provider.routing[kind]!.upstream!, account: readOpenMoBillingAccount(providerId, kind),
      readKey: () => null,
    }));
    const pi = buildPiNativeProvidersFromConfigs(withOpenMoRuntimeConfig([]), readOpenMoRuntimeKey,
      undefined, undefined, catalog, 'http://127.0.0.1:7001');
    const proxy = 'http://127.0.0.1:7001' + (anthropic ? '' : '/v1');
    expect(pi.providers[0]?.baseUrl).toBe(proxy);
    expect(pi.providers[0]?.models[0]?.baseUrl).toBe(proxy);
    expect(pi.providers[0]?.headers).toMatchObject({ 'x-cindy-pi-session-token': '$CINDY_PI_SESSION_TOKEN', 'x-cindy-pi-provider-id': id });
    expect(JSON.stringify(pi)).not.toContain(access.token);
    expect(JSON.stringify(pi)).not.toContain(route!.apiKey!);
    const path = anthropic ? '/v1/messages' : '/v1/responses';
    const target = origin + path;
    const headers = { authorization: 'Bearer ' + route!.apiKey, cookie: 'bad', 'x-test': 'bad' };
    expect((await localFetch(target, { method: 'POST' })).status).toBe(401);
    expect((await localFetch(target, { method: 'GET', headers })).status).toBe(403);
    expect((await localFetch(origin + '/v1/not-allowed', { method: 'POST', headers })).status).toBe(403);
    expect((await localFetch(target, { method: 'POST', headers: { ...headers, origin: 'https://example.org' } })).status).toBe(403);
    expect(upstream).toHaveBeenCalledTimes(1);
    upstream.mockImplementationOnce(async (url, init) => {
      expect(url).toBe('https://openmo.dev' + path);
      expect(init?.redirect).toBe('error');
      const forwarded = new Headers(init?.headers);
      expect(forwarded.get('authorization')).toBe('Bearer ' + access.token);
      expect(forwarded.has('cookie')).toBe(false);
      expect(forwarded.has('x-test')).toBe(false);
      expect(await new Response(init?.body).json()).toEqual({ model });
      return new Response('data: hello\n\n', { headers: { 'content-type': 'text/event-stream', 'set-cookie': 'private', 'x-client-request-id': 'request-999' } });
    });
    const reply = await localFetch(target + '?ignored=1', { method: 'POST', headers, body: JSON.stringify({ model }) });
    expect(reply.headers.has('set-cookie')).toBe(false);
    expect(reply.headers.get('x-client-request-id')).toBe('request-999');
    expect(await reply.text()).toBe('data: hello\n\n');
    upstream.mockResolvedValueOnce(new Response('private', { status: 401 }));
    const denied = await localFetch(target, { method: 'POST', headers, body: '{}' });
    expect(denied.status).toBe(401);
    expect(await denied.text()).not.toContain('private');
    expect(readOpenMoRuntimeKey(id, agent)).toBeNull();
  });
});
