import { OPENMO_RELAY_ORIGIN } from '@cindy/device-link';
import {
  isCommunitySkill, isCommunitySlug, publishCapability, skillAccount, skillAudience, skillLabel,
  skillScope, skillSession, skillTicket, skillVersion, submissionId, submissionStates, type SubmissionSummary,
} from '@cindy/maker-shared/openmo-submission';
import { OPENMO_ORIGIN } from '../../shared/openmo.js';
import type { OpenMoSubmissionRequest, OpenMoSubmissionResult } from '../../shared/openmoSubmissions.js';

type Dependencies = {
  fetch: typeof fetch;
  account: () => string | null;
  access: (id: string) => string | null;
  now: () => number;
};
type Session = { account: string; token: string; expires: number };
type Failure = Exclude<OpenMoSubmissionResult['status'], 'ok'>;
const base = OPENMO_RELAY_ORIGIN + '/api/skills-hub/';
const ticketEndpoint = OPENMO_ORIGIN + '/api/v1/skillhub/ticket';
const header = 'X-OpenMo-SkillHub-Token';

class FailureStatus extends Error {
  constructor(readonly status: Failure) { super(status); }
}
function check(ok: unknown, status: Failure = 'unavailable'): asserts ok {
  if (!ok) throw new FailureStatus(status);
}

function parseRequest(value: unknown): OpenMoSubmissionRequest {
  check(value && typeof value === 'object', 'invalid');
  const r = value as OpenMoSubmissionRequest;
  check(typeof r.account === 'string' && skillAccount.test(r.account), 'invalid');
  const keys = Object.keys(r).sort().join(',');
  if (r.action === 'mine' || r.action === 'available') check(keys === 'account,action', 'invalid');
  else if (r.action === 'submit') check(keys === 'account,action,skill' && isCommunitySkill(r.skill), 'invalid');
  else check((r.action === 'withdraw' || r.action === 'delete') && keys === 'account,action,id' &&
    typeof r.id === 'string' && submissionId.test(r.id), 'invalid');
  return r;
}

function summary(row: SubmissionSummary): SubmissionSummary {
  check(row && typeof row.id === 'string' && submissionId.test(row.id) && isCommunitySlug(row.slug) &&
    skillLabel(row.displayName, 80) && typeof row.version === 'string' && skillVersion.test(row.version) &&
    submissionStates.includes(row.status) && (row.reason === undefined || skillLabel(row.reason, 180)), 'failed');
  const { id, displayName, slug, version, status, reason } = row;
  return { id, displayName, slug, version, status, ...(reason ? { reason } : {}) };
}

export class OpenMoPublishSession {
  private controller = new AbortController();
  private cached?: Session;
  private pending?: Promise<Session>;
  private disabled = false;
  private writing = false;
  constructor(private readonly deps: Dependencies) {}

  private revoke(token: string) {
    if (!skillSession.test(token)) return;
    void this.deps.fetch(base + 'session/revoke', {
      method: 'POST', credentials: 'omit', redirect: 'error', cache: 'no-store',
      headers: { [header]: token }, signal: AbortSignal.timeout(3000),
    }).catch(() => undefined);
  }

  invalidate() {
    const previous = this.cached;
    this.cached = undefined;
    this.pending = undefined;
    this.disabled = false;
    this.writing = false;
    this.controller.abort();
    this.controller = new AbortController();
    if (previous) this.revoke(previous.token);
  }

  private guard(account: string, signal: AbortSignal) {
    check(!signal.aborted && !this.disabled && this.deps.account() === account);
  }

  private async request(url: string, method: string, signal: AbortSignal, credential?: string, data?: unknown) {
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (url === ticketEndpoint) {
      check(credential && /^omd_[A-Za-z0-9_-]{43}$/.test(credential));
      headers.Authorization = 'Bearer ' + credential;
    } else {
      check(url.startsWith(base));
      if (credential) {
        check(url === base + 'session' ? skillTicket.test(credential) : skillSession.test(credential));
        headers[header] = credential;
      } else check(url === base + 'health');
    }
    if (data) headers['Content-Type'] = 'application/json';
    const response = await this.deps.fetch(url, {
      method, headers, credentials: 'omit', redirect: 'error', cache: 'no-store',
      signal: AbortSignal.any([signal, AbortSignal.timeout(10000)]),
      ...(data ? { body: JSON.stringify(data) } : {}),
    });
    check(!response.redirected && (!response.url || response.url === url));
    if (response.status === 404 && url === ticketEndpoint && !signal.aborted) this.disabled = true;
    if (response.status === 401 && !signal.aborted && credential === this.cached?.token) this.cached = undefined;
    check(response.status === 200, response.status === 429 ? 'limited' : response.status === 409 ? 'conflict'
      : [400, 413].includes(response.status) ? 'invalid' : [401, 403, 404].includes(response.status) ? 'unavailable' : 'failed');
    return response.json();
  }

  private async available(account: string, signal: AbortSignal) {
    this.guard(account, signal);
    const result = await this.request(base + 'health', 'GET', signal);
    this.guard(account, signal);
    check(result?.ok === true && Array.isArray(result.capabilities) && result.capabilities.includes(publishCapability));
  }

  private async acquire(account: string, signal: AbortSignal): Promise<Session> {
    await this.available(account, signal);
    this.guard(account, signal);
    const access = this.deps.access(account);
    check(access);
    const issued = await this.request(ticketEndpoint, 'POST', signal, access);
    this.guard(account, signal);
    check(issued?.account_id === account && issued.audience === skillAudience && issued.scope === skillScope &&
      Number.isInteger(issued.expires_in) && issued.expires_in >= 1 && issued.expires_in <= 60 &&
      typeof issued.ticket === 'string' && skillTicket.test(issued.ticket));
    const start = this.deps.now();
    const granted = await this.request(base + 'session', 'POST', signal, issued.ticket);
    check(typeof granted?.token === 'string' && skillSession.test(granted.token));
    try {
      this.guard(account, signal);
      check(granted.account_id === account && granted.audience === skillAudience && granted.scope === skillScope &&
        Number.isInteger(granted.expires_in) && granted.expires_in >= 60 && granted.expires_in <= 600);
    } catch (error) {
      this.revoke(granted.token);
      throw error;
    }
    return this.cached = { account, token: granted.token, expires: start + granted.expires_in * 1000 - 15000 };
  }

  private async session(account: string, signal: AbortSignal) {
    if (this.cached?.account === account && this.deps.now() < this.cached.expires) return this.cached;
    const pending = this.pending ??= this.acquire(account, signal);
    try { return await pending; }
    finally { if (this.pending === pending) this.pending = undefined; }
  }

  async execute(input: unknown): Promise<OpenMoSubmissionResult> {
    const { signal } = this.controller;
    let write = false;
    try {
      const request = parseRequest(input);
      const { account, action } = request;
      this.guard(account, signal);
      if (action === 'available') {
        await this.available(account, signal);
        return { status: 'ok', items: [] };
      }
      if (action !== 'mine') {
        check(!this.writing, 'conflict');
        write = this.writing = true;
      }
      const session = await this.session(account, signal);
      const call = async (route: string, method: string, data?: unknown) => {
        this.guard(account, signal);
        check(session.account === account && this.cached === session && session.expires > this.deps.now());
        const result = await this.request(base + route, method, signal, session.token, data);
        this.guard(account, signal);
        return result;
      };
      if (request.action === 'submit') {
        const init = await call('skills/publish/init', 'POST');
        check(typeof init?.uploadId === 'string' && submissionId.test(init.uploadId), 'failed');
        const created = await call('skills/publish/commit', 'POST', { uploadId: init.uploadId, skill: request.skill });
        const item = summary(created);
        check(item.status === 'pending_review' && item.slug === request.skill.slug && item.version === request.skill.version, 'failed');
        return { status: 'ok', items: [item] };
      }
      if (request.action === 'delete' || request.action === 'withdraw') {
        const withdrawing = request.action === 'withdraw';
        const row = await call('users/published/' + request.id + (withdrawing ? '/withdraw' : ''), withdrawing ? 'POST' : 'DELETE');
        check(row?.id === request.id && row.status === 'withdrawn', 'failed');
        return { status: 'ok', items: withdrawing ? [summary(row)] : [] };
      }
      const result = await call('users/published', 'GET');
      check(Array.isArray(result?.items) && result.items.length <= 10000, 'failed');
      return { status: 'ok', items: result.items.map(summary) };
    } catch (error) {
      return { status: signal.aborted ? 'unavailable' : error instanceof FailureStatus ? error.status : 'failed' };
    } finally {
      if (write && !signal.aborted) this.writing = false;
    }
  }
}
