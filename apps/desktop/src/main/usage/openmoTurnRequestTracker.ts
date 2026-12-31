import { isOpenMoRequestId, normalizeOpenMoBilling, type OpenMoAgent, type OpenMoBilling, type OpenMoBillingScope } from '../../shared/openmoBilling.js';
import { openMoOrigin, openMoTarget, type ResolveBillingTarget } from './openmoBillingTarget.js';

type Bucket = {
  sessionId: string;
  lifetime: symbol;
  scope: OpenMoBillingScope;
  ids: Set<string>;
  incomplete: boolean;
  sealed?: OpenMoBilling;
  extend?: (bill: OpenMoBilling) => void;
};
type Session = { id: string; remoteHostId?: unknown; agentDeviceId?: unknown };
interface Response {
  status: number;
  method: string;
  url: string;
  upstreamBase: string;
  responseHeaders: Readonly<Record<string, string>>;
  outboundHeaders?: Readonly<Record<string, string>>;
  requestHeaders?: object;
}

export class OpenMoTurnRequestTracker {
  private readonly latest = new Map<string, Bucket>();
  private readonly requests = new WeakMap<object, Bucket | null>();
  private readonly sealed = new WeakMap<OpenMoBilling, Bucket>();

  constructor(private resolve: ResolveBillingTarget) {}

  begin(sessionId: string, providerId: string | null | undefined, agent: OpenMoAgent) {
    const scope = providerId && this.resolve(providerId, agent)?.scope;
    if (!scope) return this.discard(sessionId);
    const previous = this.latest.get(sessionId);
    const lifetime = previous?.scope.scopeKey === scope.scopeKey ? previous.lifetime : Symbol();
    this.latest.set(sessionId, { sessionId, scope, lifetime, ids: new Set(), incomplete: false });
  }

  bindRequest(sessionId: string | null | undefined, headers: object) {
    if (!this.requests.has(headers)) this.requests.set(headers, sessionId ? this.latest.get(sessionId) ?? null : null);
  }

  tracks(sessionId: string, agent: string) {
    return this.latest.get(sessionId)?.scope.agent === agent;
  }

  onExtension(bill: OpenMoBilling, extend: (bill: OpenMoBilling) => void) {
    const bucket = this.sealed.get(bill);
    if (!bucket || this.latest.get(bucket.sessionId)?.lifetime !== bucket.lifetime) return;
    this.sealed.delete(bill);
    bucket.extend = extend;
    this.flushExtension(bucket);
  }

  private flushExtension(bucket: Bucket) {
    const { sealed, extend } = bucket;
    if (!sealed || !extend || sealed.requestIds.length === bucket.ids.size) return;
    const next = { ...sealed, requestIds: [...bucket.ids], status: 'pending' as const };
    bucket.sealed = next;
    extend(next);
  }

  observe(sessionId: string | null | undefined, providerId: string | null | undefined, agent: OpenMoAgent, ctx: Response) {
    if (!sessionId || !providerId || ctx.status < 200 || ctx.status >= 300 || ctx.method !== 'POST') return;
    const latest = this.latest.get(sessionId);
    const bucket = ctx.requestHeaders ? this.requests.get(ctx.requestHeaders) : latest;
    if (!bucket || bucket.sessionId !== sessionId || bucket.lifetime !== latest?.lifetime ||
        bucket.scope.agent !== agent || bucket.scope.providerId !== providerId) return;
    const path = ctx.url.split('?', 1)[0]!;
    if (!/^(?:\/v1)?\/(?:messages|responses(?:\/compact)?|chat\/completions)$/.test(path)) return;
    const origin = openMoOrigin(ctx.upstreamBase);
    if (!origin) return;
    const target = this.resolve(providerId, agent);
    if (!target || target.upstream !== origin) return;
    if (target.scope.authMode === 'openmo-api-key' && ctx.outboundHeaders) {
      for (const [name, value] of Object.entries(ctx.outboundHeaders)) {
        if (name.toLowerCase() === 'authorization' && value !== 'Bearer ' + target.credential) return;
        if (name.toLowerCase() === 'x-api-key' && value !== target.credential) return;
      }
    }
    const id = ctx.responseHeaders['x-client-request-id'];
    if (bucket.scope.scopeKey !== target.scope.scopeKey || !isOpenMoRequestId(id)) {
      if (!bucket.sealed) bucket.incomplete = true;
      return;
    }
    bucket.ids.add(id);
    this.flushExtension(bucket);
  }

  seal(session: Session, providerId: string | null | undefined, agent: OpenMoAgent, recordedAt = Date.now()) {
    if (session.remoteHostId || session.agentDeviceId) return;
    const latest = this.latest.get(session.id);
    const bucket = latest?.scope.agent === agent && !latest.sealed ? latest : undefined;
    providerId ??= bucket?.scope.providerId;
    if (!providerId) return;
    const current = this.resolve(providerId, agent)?.scope;
    const scope = bucket?.scope ?? current;
    if (!scope || scope.providerId !== providerId || scope.agent !== agent) return;
    const requestIds = [...(bucket?.ids ?? [])];
    const billing = normalizeOpenMoBilling({
      ...scope, status: requestIds.length && scope.scopeKey === current?.scopeKey ? 'pending' : 'unavailable',
      recordedAt, requestIds, incomplete: bucket?.incomplete, items: [], recordedActualUsd: 0,
    });
    if (bucket && billing) {
      bucket.sealed = billing;
      this.sealed.set(billing, bucket);
    }
    return billing;
  }

  discard(sessionId: string) {
    this.latest.delete(sessionId);
  }

  reset() {
    this.latest.clear();
  }
}

export const openMoRequests = new OpenMoTurnRequestTracker(openMoTarget);

export function observeOpenMoFetch(
  fetchImpl: typeof fetch, sessionId: string | null | undefined, providerId: string, agent: OpenMoAgent,
): typeof fetch {
  if (!sessionId) return fetchImpl;
  return async (input, init) => {
    const requestHeaders = {};
    openMoRequests.bindRequest(sessionId, requestHeaders);
    const response = await fetchImpl(input, init);
    try {
      const url = new URL(response.url || (input instanceof Request ? input.url : String(input)));
      if (!response.redirected) openMoRequests.observe(sessionId, providerId, agent, {
        requestHeaders,
        status: response.status, method: init?.method ?? (input instanceof Request ? input.method : 'POST'),
        url: url.pathname, upstreamBase: url.href,
        responseHeaders: { 'x-client-request-id': response.headers.get('x-client-request-id') ?? '' },
        outboundHeaders: Object.fromEntries(new Headers(init?.headers)),
      });
    } catch {
      return response;
    }
    return response;
  };
}
