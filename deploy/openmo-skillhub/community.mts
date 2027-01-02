import { randomBytes, randomUUID } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import { skillAccount, skillAudience, skillScope, skillSession, skillTicket, submissionId } from '../../packages/maker-shared/src/openmoSubmission.ts';
import { record, sha, valid } from './intake/content.mts';
import { Market, MarketError } from './store.mts';
import { Submissions } from './submissions.mts';

type Identity = { account_id: string; display_name: string };
type Session = { owner: Identity; expires: number; attempts: number; upload?: string };
export type CommunityOptions = { license: string; fetch?: typeof fetch; now?: () => number };
const redeemUrl = 'https://openmo.dev/api/v1/skillhub/redeem';
const unauthorized = () => new MarketError(401, 'UNAUTHORIZED');
const limited = () => new MarketError(429, 'LIMIT_REACHED');
const unavailable = () => new MarketError(503, 'SERVICE_UNAVAILABLE');
const lifetime = 300;

export function credential(req: IncomingMessage) {
  const value = req.headers['x-openmo-skillhub-token'];
  if (typeof value !== 'string' || !value || req.headers.authorization !== undefined ||
    req.headers.cookie !== undefined || req.headers['proxy-authorization'] !== undefined) throw unauthorized();
  return value;
}

export class Community {
  private readonly sessions = new Map<string, Session>();
  readonly submissions: Submissions;
  private readonly now: () => number;
  private active = 0;
  constructor(dir: string, market: Market, private readonly options: CommunityOptions) {
    this.now = options.now ?? Date.now;
    this.submissions = new Submissions(dir, market, options.license);
  }

  private async redeem(ticket: string): Promise<Identity> {
    if (!skillTicket.test(ticket)) throw unauthorized();
    if (this.active >= 16) throw limited();
    this.active++;
    try {
      const res = await (this.options.fetch ?? fetch)(redeemUrl, {
        method: 'POST', redirect: 'error', credentials: 'omit', cache: 'no-store',
        headers: { Authorization: 'Bearer ' + ticket }, signal: AbortSignal.timeout(5000),
      });
      if (res.status === 401 || res.status === 403) throw unauthorized();
      if (res.status === 429) throw limited();
      if (res.status !== 200 || res.redirected || (res.url && res.url !== redeemUrl) ||
        Number(res.headers.get('content-length')) > 2048) throw unavailable();
      const data: unknown = await res.json();
      if (!record(data) || data.audience !== skillAudience || data.scope !== skillScope ||
        typeof data.account_id !== 'string' || !skillAccount.test(data.account_id) ||
        typeof data.display_name !== 'string' || data.display_name.length > 128) throw unauthorized();
      return { account_id: data.account_id, display_name: data.display_name };
    } catch (error) {
      if (error instanceof MarketError) throw error;
      throw unavailable();
    } finally {
      this.active--;
    }
  }

  async session(ticket: string) {
    const now = this.now();
    for (const [key, session] of this.sessions) if (session.expires <= now) this.sessions.delete(key);
    const owner = await this.redeem(ticket);
    if (this.sessions.size >= 2048 ||
      [...this.sessions.values()].filter(s => s.owner.account_id === owner.account_id).length >= 12) throw limited();
    const token = 'omss_' + randomBytes(32).toString('base64url');
    this.sessions.set(sha(token), { owner, expires: this.now() + lifetime * 1000, attempts: 0 });
    return { token, account_id: owner.account_id, expires_in: lifetime, audience: skillAudience, scope: skillScope };
  }

  private lookup(token: string) {
    const key = sha(token);
    const session = this.sessions.get(key);
    if (!skillSession.test(token) || !session || session.expires <= this.now()) {
      this.sessions.delete(key);
      throw unauthorized();
    }
    return session;
  }

  async request(route: string, method: string, req: IncomingMessage, read: () => Promise<Record<string, unknown>>) {
    const token = credential(req);
    if (route === 'session' && method === 'POST') return this.session(token);
    const session = this.lookup(token);
    const account = session.owner.account_id;
    if (route === 'session/revoke' && method === 'POST') {
      this.sessions.delete(sha(token));
      return { revoked: true };
    }
    if (route === 'users/published' && method === 'GET') return { items: this.submissions.mine(account) };
    if (method === 'POST' && route === 'skills/publish/init') {
      if (++session.attempts > 12) throw limited();
      session.upload = randomUUID();
      return { uploadId: session.upload };
    }
    if (method === 'POST' && route === 'skills/publish/commit') {
      const body = await read();
      this.lookup(token);
      if (!session.upload || body.uploadId !== session.upload) throw unauthorized();
      session.upload = undefined;
      valid(Object.keys(body).sort().join(',') === 'skill,uploadId');
      return this.submissions.submit(account, body.skill, this.now());
    }
    const match = /^users\/published\/([^/]+)(\/withdraw)?$/.exec(route);
    if (match && submissionId.test(match[1]) && method === (match[2] ? 'POST' : 'DELETE')) {
      return this.submissions.remove(account, match[1], method === 'DELETE');
    }
    throw new MarketError(404, 'NOT_FOUND');
  }
}
