import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildTurnUsageDetails, mergeTurnUsageDetailsForMessage, normalizeTurnUsageDetails } from '../../../shared/turnUsageDetails.js';
import { usdMoney } from '../../../shared/regionalMoney.js';
import type { OpenMoAgent } from '../../../shared/openmoBilling.js';
import { OpenMoBillingReconciler, reconcileBill, type BillingMessage } from '../openmoBillingReconciler.js';
import { bindOpenMoBillingTarget, resolveOpenMoTarget } from '../openmoBillingTarget.js';
import { observeOpenMoFetch, openMoRequests, OpenMoTurnRequestTracker } from '../openmoTurnRequestTracker.js';

const manual = { providerId: 'manual', source: 'user', authStrategy: 'api-key-header', upstream: 'https://openmo.dev/v1',
  readKey: () => 'sk-' + 'x'.repeat(50) };
const resolve = (providerId: string, agent: OpenMoAgent) => resolveOpenMoTarget(agent, { ...manual, providerId });
const ctx = (id: string, url = '/v1/responses') => ({ status: 200, method: 'POST', url, upstreamBase: manual.upstream,
  responseHeaders: { 'x-client-request-id': id } });
const item = (id: string, amount = 0.12) => ({
  client_request_id: id, request_id: 'client:' + id, model: 'deepseek', billing_type: 'balance',
  cache_read_cost: 0.01, cache_creation_cost: 0.02, total_cost: 0.24, actual_cost: amount, rate_multiplier: amount / 0.24,
});
function pending(...ids: string[]): BillingMessage {
  const tracker = new OpenMoTurnRequestTracker(resolve);
  tracker.begin('s', 'manual', 'pi');
  for (const id of ids) tracker.observe('s', 'manual', 'pi', ctx(id));
  return { sessionId: 's', clientId: 'a', billing: tracker.seal({ id: 's' }, 'manual', 'pi')! };
}

afterEach(() => { openMoRequests.reset(); bindOpenMoBillingTarget(() => null); vi.useRealTimers(); });

describe('OpenMo billing', () => {
  it('isolates account sessions and local keys, rejecting unrelated credentials and modified endpoints', () => {
    const controller = new AbortController();
    const account = { userId: '8', keyId: 92, token: 'omk.' + 'Z'.repeat(43), upstream: 'http://127.0.0.1:9911/v1', signal: controller.signal };
    const config = { ...manual, providerId: 'openmo-account-id', upstream: account.upstream, account };
    const target = resolveOpenMoTarget('pi', config)!;
    expect(target.scope.authMode).toBe('openmo-authorized');
    expect(target.scope.scopeKey).not.toBe(resolve('manual', 'pi')!.scope.scopeKey);
    expect(resolve('manual', 'pi')!.scope.authMode).toBe('openmo-api-key');
    expect(JSON.stringify(target.scope)).not.toContain(account.token);
    expect(resolveOpenMoTarget('pi', { ...config, upstream: 'http://127.0.0.1:9912' })).toBeNull();
    controller.abort();
    expect(resolveOpenMoTarget('pi', config)).toBeNull();
    for (const upstream of ['http://openmo.dev', 'https://openmo.dev.evil.invalid', 'https://bad@openmo.dev',
      'https://openmo.dev:8080', 'http://127.0.0.1:9911', 'https://example.com']) {
      expect(resolveOpenMoTarget('codex', { ...manual, providerId: 'openmo', upstream })).toBeNull();
    }
    expect(resolve('xd', 'pi')).toBeNull();
    for (const providerId of ['openai', 'anthropic', 'xai']) {
      expect(resolveOpenMoTarget('pi', { ...manual, source: 'builtin', providerId })).toBeNull();
      expect(resolveOpenMoTarget('pi', { ...manual, authStrategy: 'oauth-token', providerId })).toBeNull();
    }
  });

  it('associates simultaneous header arrivals with only their own session and seals once', () => {
    const t = new OpenMoTurnRequestTracker(resolve);
    for (const agent of ['pi', 'claude-code', 'codex'] as const) {
      t.begin(agent, 'manual', agent);
      t.observe(agent, 'manual', agent, ctx('request-' + agent));
      t.observe(agent, 'manual', agent, ctx('request-' + agent));
      t.observe(agent, 'manual', agent, ctx('probe-1234', '/v1/messages/count_tokens'));
      t.observe(agent, 'manual', agent, ctx('probe-1234', '/v1/models'));
      t.observe(agent, 'manual', agent, { ...ctx('other-1234'), upstreamBase: 'https://example.com' });
      t.observe(agent, 'manual', agent, { ...ctx('other-1234'), status: 429 });
      t.observe(agent, 'manual', agent, { ...ctx('wrongId-1'), outboundHeaders: { Authorization: 'Bearer replaced' } });
      t.observe(agent, 'manual', agent, { ...ctx('wrongId-2'), outboundHeaders: { 'X-API-Key': 'replaced' } });
      t.observe(agent, 'manual', agent, { ...ctx('other-1234'), outboundHeaders: { authorization: 'Bearer replaced' } });
    }
    for (const agent of ['codex', 'pi', 'claude-code'] as const) {
      t.observe(agent, 'manual', agent, ctx('more-' + agent + '-1', '/v1/messages?beta=true'));
      const bill = t.seal({ id: agent }, 'manual', agent)!;
      expect(bill.requestIds).toEqual(['request-' + agent, 'more-' + agent + '-1']);
      expect(JSON.stringify(bill)).not.toContain(manual.readKey());
      expect(t.seal({ id: agent }, 'manual', agent)?.status).toBe('unavailable');
      expect(t.seal({ id: agent, remoteHostId: 'remote' }, 'manual', agent)).toBeUndefined();
    }
  });

  it.each(['pi', 'claude-code', 'codex'] as const)('keeps %s follow-up requests with their original reply across turns', agent => {
    const tracker = new OpenMoTurnRequestTracker(resolve);
    const session = { id: 'thread' };
    const observe = (id: string, requestHeaders?: object) =>
      tracker.observe(session.id, 'manual', agent, { ...ctx(id), requestHeaders });
    const late = {};
    tracker.begin(session.id, 'manual', agent);
    tracker.bindRequest(session.id, late);
    observe('request-first');
    const first = tracker.seal(session, 'manual', agent, 1000)!;
    expect(first.requestIds).toEqual(['request-first']);
    observe('request-background');
    const extend = vi.fn();
    tracker.onExtension(first, extend);
    expect(extend).toHaveBeenCalledWith(expect.objectContaining({
      status: 'pending', recordedAt: 1000, requestIds: ['request-first', 'request-background'],
    }));
    observe('request-background');
    expect(extend).toHaveBeenCalledOnce();
    tracker.begin(session.id, 'manual', agent);
    tracker.bindRequest(session.id, late);
    observe('request-late', late);
    observe('request-second');
    expect(extend).toHaveBeenCalledTimes(2);
    expect(extend).toHaveBeenLastCalledWith(expect.objectContaining({
      requestIds: ['request-first', 'request-background', 'request-late'], recordedAt: 1000,
    }));
    expect(tracker.seal(session, 'manual', agent, 2000)?.requestIds).toEqual(['request-second']);
    expect(first.requestIds).toEqual(['request-first']);
  });

  it('rejects delayed replies after account, session and credential changes', () => {
    let key = 'first';
    const tracker = new OpenMoTurnRequestTracker((providerId, agent) =>
      resolveOpenMoTarget(agent, { ...manual, providerId, readKey: () => key }));
    const observe = (id: string, requestHeaders?: object) =>
      tracker.observe('thread', 'manual', 'pi', { ...ctx(id), requestHeaders });
    const headers = {};
    tracker.begin('thread', 'manual', 'pi');
    tracker.bindRequest('thread', headers);
    observe('request-first');
    const bill = tracker.seal({ id: 'thread' }, 'manual', 'pi')!;
    const extend = vi.fn();
    tracker.onExtension(bill, extend);
    key = 'changed';
    observe('request-changed', headers);
    key = 'first';
    tracker.discard('thread');
    tracker.begin('thread', 'manual', 'pi');
    observe('request-stale', headers);
    const incoming = {};
    tracker.bindRequest('thread', incoming);
    tracker.reset();
    tracker.begin('thread', 'manual', 'pi');
    observe('request-stale-owner', incoming);
    expect(extend).not.toHaveBeenCalled();
    expect(tracker.seal({ id: 'thread' }, 'manual', 'pi')?.requestIds).toEqual([]);
  });

  it('preserves saved bills across token and duration updates without importing estimates', () => {
    const message = pending('request-A');
    const existing = buildTurnUsageDetails({ openmoBilling: message.billing, outputTokens: 14 })!;
    const incoming = buildTurnUsageDetails({ turnDurationMs: 12, estimatedAmounts: [usdMoney(80, 'value-estimate')] })!;
    const merged = normalizeTurnUsageDetails(mergeTurnUsageDetailsForMessage(existing, incoming))!;
    expect(merged.openmoBilling).toEqual(message.billing);
    expect(merged.estimatedAmounts).toBeUndefined();
    expect(merged.outputTokens).toBe(14);
    expect(merged.turnDurationMs).toBe(12);
    expect(incoming.openmoBilling).toBeUndefined();
  });

  it('batches, reconciles partial replies once and ignores foreign ids and malformed bills', async () => {
    vi.useFakeTimers();
    const balance = vi.fn();
    const request = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ currency: 'USD', items: [
        item('request-A'), item('request-A'), item('request-X'), item('request-B', -3)],
        balance: { scope: 'key_quota', remaining: 8, quota: 10, quota_used: 2 } }))
      .mockResolvedValueOnce(Response.json({ currency: 'USD', items: [item('request-A'), item('request-B', 0.24)] }));
    const message = pending('request-A', 'request-B');
    let bill = message.billing;
    const reconciler = new OpenMoBillingReconciler({ resolve, request, balance,
      async persist(m, rows, final) { bill = reconcileBill(m.billing, rows, final); return bill; } });
    reconciler.enqueue(message);
    reconciler.enqueue(message);
    await vi.advanceTimersByTimeAsync(500);
    expect(request).toHaveBeenCalledWith('https://openmo.dev/v1/sub2api/billing/requests', expect.objectContaining({
      redirect: 'error', credentials: 'omit', cache: 'no-store', method: 'POST',
      body: JSON.stringify({ client_request_ids: message.billing.requestIds }),
    }));
    expect(balance).toHaveBeenCalledWith(expect.objectContaining({ scope: expect.objectContaining({ scopeKey: bill.scopeKey }) }),
      { scope: 'key_quota', quotaUsed: 2, remaining: 8, quota: 10 });
    expect(bill).toMatchObject({ status: 'pending', recordedActualUsd: 0.12, rateMultiplier: 0.5 });
    await vi.advanceTimersByTimeAsync(1500);
    expect(request.mock.calls[1]![1]!.body).toBe(JSON.stringify({ client_request_ids: ['request-B'] }));
    expect(bill).toMatchObject({ status: 'settled', recordedActualUsd: 0.36, rateMultiplier: 0.75,
      originalUsd: 0.48, cacheReadCostUsd: 0.02, cacheCreationCostUsd: 0.04 });
    expect(reconcileBill(bill, bill.items, true)).toEqual(bill);
    expect(JSON.stringify(bill)).not.toContain('sk-');
    reconciler.dispose();
  });

  it.each([401, 403, 503, 0])('stops polling after loss of scope, revocation or bounded retries (%i)', async code => {
    vi.useFakeTimers();
    const message = pending('request-A');
    let bill = message.billing;
    const request = vi.fn<typeof fetch>(async () => new Response(null, { status: code || 500 }));
    const reconciler = new OpenMoBillingReconciler({ balance: vi.fn(), request,
      resolve: code ? resolve : () => resolveOpenMoTarget('pi', { ...manual, readKey: () => 'replacement' }),
      async persist(m, rows, final) { bill = reconcileBill(m.billing, rows, final); return bill; } });
    reconciler.enqueue(message);
    await vi.advanceTimersByTimeAsync(30000);
    expect(request).toHaveBeenCalledTimes(!code ? 0 : code === 503 ? 5 : 1);
    expect(bill).toMatchObject({ status: 'unavailable', recordedActualUsd: 0 });
    reconciler.dispose();
  });

  it('observes a protocol bridge when the headers arrive even if the body is never consumed', async () => {
    bindOpenMoBillingTarget(resolve);
    openMoRequests.begin('bridge', 'manual', 'claude-code');
    const body = new ReadableStream<Uint8Array>({});
    const request = observeOpenMoFetch(async () => new Response(body, {
      headers: { 'x-client-request-id': 'request-bridge' },
    }), 'bridge', 'manual', 'claude-code');
    const response = await request('https://openmo.dev/v1/responses', { method: 'POST' });
    expect(response.bodyUsed).toBe(false);
    expect(openMoRequests.seal({ id: 'bridge' }, 'manual', 'claude-code')?.requestIds).toEqual(['request-bridge']);
    await response.body?.cancel();
  });

  it('binds a bridge fetch before awaiting headers, including a request made during the gap', async () => {
    bindOpenMoBillingTarget(resolve);
    const session = { id: 'bridge' };
    const replies = [Promise.withResolvers<Response>(), Promise.withResolvers<Response>()];
    const request = observeOpenMoFetch(vi.fn<typeof fetch>()
      .mockReturnValueOnce(replies[0]!.promise)
      .mockReturnValueOnce(replies[1]!.promise), session.id, 'manual', 'claude-code');
    const send = () => request('https://openmo.dev/v1/chat/completions', { method: 'POST' });
    const reply = (id: string) => new Response(null, { headers: { 'x-client-request-id': id } });
    openMoRequests.begin(session.id, 'manual', 'claude-code');
    openMoRequests.observe(session.id, 'manual', 'claude-code', ctx('request-first'));
    const first = openMoRequests.seal(session, 'manual', 'claude-code')!;
    const extend = vi.fn();
    openMoRequests.onExtension(first, extend);
    const idle = send();
    openMoRequests.begin(session.id, 'manual', 'claude-code');
    const next = send();
    replies[1]!.resolve(reply('request-next'));
    await next;
    replies[0]!.resolve(reply('request-idle'));
    await idle;
    expect(extend).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ requestIds: ['request-first', 'request-idle'] }));
    expect(openMoRequests.seal(session, 'manual', 'claude-code')?.requestIds).toEqual(['request-next']);
  });

  it('aborts in-flight requests on credential change without retrying them under a new key', async () => {
    vi.useFakeTimers();
    let active = resolve('manual', 'pi');
    let signal: AbortSignal | null | undefined;
    const request = vi.fn<typeof fetch>(async (_, init) => {
      signal = init?.signal;
      return new Promise<Response>((_, reject) => signal?.addEventListener('abort', () => reject(new Error('aborted'))));
    });
    const persist = vi.fn(async () => null);
    const reconciler = new OpenMoBillingReconciler({ request, persist, balance: vi.fn(), resolve: () => active });
    const message = pending('request-A');
    reconciler.enqueue(message);
    await vi.advanceTimersByTimeAsync(500);
    expect(signal?.aborted).toBe(false);
    active = resolveOpenMoTarget('pi', { ...manual, readKey: () => 'replacement' });
    reconciler.invalidateChangedCredentials();
    await vi.advanceTimersByTimeAsync(30000);
    expect(signal?.aborted).toBe(true);
    expect(persist).toHaveBeenCalledWith(message, [], true);
    expect(request).toHaveBeenCalledTimes(1);
    reconciler.dispose();
  });

  it('settles another engine sharing a credential when the first engine is disabled', async () => {
    vi.useFakeTimers();
    const pi = pending('request-Pi');
    const claude: BillingMessage = { sessionId: 'other', clientId: 'other',
      billing: { ...pending('request-Claude').billing, agent: 'claude-code' } };
    const request = vi.fn<typeof fetch>(async () => Response.json({ currency: 'USD', items: [item('request-Claude')] }));
    const saved = new Map<string, string>();
    const reconciler = new OpenMoBillingReconciler({
      resolve: (id, agent) => agent === 'pi' ? null : resolve(id, agent),
      request, balance: vi.fn(),
      async persist(message, items, final) {
        const bill = reconcileBill(message.billing, items, final);
        saved.set(message.sessionId, bill.status);
        return bill;
      },
    });
    reconciler.enqueue(pi);
    reconciler.enqueue(claude);
    await vi.advanceTimersByTimeAsync(500);
    expect(saved.get('s')).toBe('unavailable');
    expect(saved.get('other')).toBe('settled');
    expect(request).toHaveBeenCalledOnce();
    expect(request.mock.calls[0]?.[1]?.body).toBe(JSON.stringify({ client_request_ids: ['request-Claude'] }));
    reconciler.dispose();
  });

  it('keeps batches at 50, coalescing concurrent turns with matching credentials', async () => {
    vi.useFakeTimers();
    const request = vi.fn<typeof fetch>(async () => Response.json({ currency: 'USD', items: [] }));
    const reconciler = new OpenMoBillingReconciler({ resolve, request, persist: vi.fn(), balance: vi.fn() });
    reconciler.enqueue(pending(...Array.from({ length: 50 }, (_, index) => 'request-' + index)));
    reconciler.enqueue({ ...pending('request-Z'), sessionId: 's2' });
    await vi.advanceTimersByTimeAsync(500);
    expect(request.mock.calls.map(([, init]) => JSON.parse(String(init?.body)).client_request_ids.length)).toEqual([50, 1]);
    reconciler.dispose();
  });
});
