import { readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { AppError, invalidParams, notFound, rateLimited } from '@cindy/device-link-sharing/errors';
import type { IdentityCardExpectation, IdentityCardVerifier } from '@cindy/device-link-sharing/identity-card';
import { createProviderShareService, type ProviderShareActor } from '@cindy/device-link-sharing/provider-shares';
import { createSharingRepositories, emptySharingState, type SharingState, type SharingStorage } from '@cindy/device-link-sharing/repositories';
import { PROVIDER_SHARE_RELAY_CAPABILITY } from '@cindy/device-link-protocol';
import { createSecret, hashSecret, isSha256Hex } from './credentials';
import { RelayError } from './errors';
import type { HubLimits } from './hub';
import { OpenMoShareSockets, type SharingSession } from './openmoShareSocket';

const MAX_BYTES = 16 * 1024 * 1024;

class ShareStorage implements SharingStorage {
  private queue = Promise.resolve();
  private pending = 0;

  private constructor(private file: string, private state: SharingState, private now: () => number) {}

  static async open(dir: string, now: () => number) {
    const file = path.join(dir, 'openmo-provider-shares.json');
    const raw = await readFile(file, 'utf8').catch(error => {
      if (error.code !== 'ENOENT') throw error;
      return null;
    });
    const state = raw === null ? emptySharingState() : JSON.parse(raw) as SharingState;
    if (state.version !== 1 || ![state.shares, state.requests, state.links, state.bindings].every(Array.isArray)) {
      throw new RelayError('STATE_INVALID', 'invalid sharing state');
    }
    return new ShareStorage(file, state, now);
  }

  read() { return this.state; }

  transaction<T>(work: (draft: SharingState) => Promise<T>, current?: () => boolean, issuer?: string): Promise<T> {
    if (this.pending >= 64) throw rateLimited();
    this.pending++;
    const job = this.queue.then(async () => {
      if (current && !current()) throw new RelayError('RELAY_CREDENTIAL_INVALID', 'session expired');
      const draft = structuredClone(this.state);
      const result = await work(draft);
      const now = this.now();
      const cutoff = now - 86_400_000;
      draft.requests = draft.requests.filter(item => item.expiresAt > cutoff);
      draft.links = draft.links.filter(item => item.expiresAt > cutoff);
      if (issuer) {
        const own = new Set(draft.shares.filter(item => item.ownerAccountId === issuer).map(item => item.shareId));
        if (own.size > 256 || draft.links.filter(l => l.state === 'unused' && l.expiresAt > now && own.has(l.shareId)).length > 128) {
          throw rateLimited();
        }
      }
      const data = JSON.stringify(draft);
      if (Buffer.byteLength(data) > MAX_BYTES) throw rateLimited();
      await writeFile(this.file + '.next', data, { mode: 0o600, flush: true });
      if (current && !current()) throw new RelayError('RELAY_CREDENTIAL_INVALID', 'session expired');
      await rename(this.file + '.next', this.file);
      this.state = draft;
      return result;
    });
    this.queue = job.then(() => { this.pending--; }, () => { this.pending--; });
    return job;
  }
}

interface Card extends IdentityCardExpectation {
  session: string;
  expires: number;
}

export async function openProviderShares(dir: string, now: () => number, limits: HubLimits) {
  const storage = await ShareStorage.open(dir, now);
  const sockets = new OpenMoShareSockets(now, limits, () => storage.read().shares);
  const cards = new Map<string, Card>();
  const limitsByAccount = new Map<string, { start: number; requests: number }>();
  const sweep = setInterval(() => {
    for (const [key, card] of cards) if (card.expires <= now()) cards.delete(key);
    for (const [key, item] of limitsByAccount) if (item.start + 60_000 <= now()) limitsByAccount.delete(key);
  }, 30_000);
  sweep.unref();

  function authorize(session: SharingSession): IdentityCardVerifier {
    const invalid = () => new AppError('PROVIDER_SHARE_IDENTITY_INVALID', 403, 'invalid identity');
    return {
      async verify(token, expected) {
        const digest = hashSecret(token);
        const card = cards.get(digest);
        if (!card || card.session !== session.key || card.expires <= now() || card.subject !== expected.subject
          || card.nonce !== expected.nonce || card.purpose !== expected.purpose || !session.valid()) throw invalid();
        cards.delete(digest);
        return { displayName: 'OpenMo ' + card.subject, avatarUrl: null, region: 'global' };
      },
      async inspect() { throw invalid(); },
    };
  }

  async function request(session: SharingSession, method: string, suffix: string, body: Record<string, unknown>) {
    const actor: ProviderShareActor = session.actor;
    if (!session.valid()) throw new RelayError('RELAY_CREDENTIAL_INVALID', 'session expired');
    const scope = { read: () => storage.read(), transaction: <T>(work: (draft: SharingState) => Promise<T>) =>
      storage.transaction(work, session.valid, suffix === '/links' ? actor.accountId : undefined) };
    const repo = createSharingRepositories(scope, 'account:' + actor.accountId).providers;
    const service = createProviderShareService(repo, {
      now, identityCards: authorize(session), hostCapability: PROVIDER_SHARE_RELAY_CAPABILITY,
      hostStatus: async (account, device) => sockets.hostStatus(account, device),
    });
    if (method === 'GET') {
      if (!suffix) return { shares: await service.listOwner(actor) };
      if (suffix === '/received') return { shares: await service.listReceived(actor) };
      const request = /^\/requests\/([a-f0-9-]{36})$/.exec(suffix);
      if (request) return service.getRequest(actor, request[1]);
      throw notFound();
    }
    if (method !== 'POST') throw notFound();
    let rate = limitsByAccount.get(actor.accountId);
    if (!rate || rate.start + 60_000 <= now()) {
      rate = { start: now(), requests: 0 };
      limitsByAccount.set(actor.accountId, rate);
    }
    if (++rate.requests > 120) throw rateLimited();
    if (suffix === '/identity') {
      const { purpose, nonce } = body;
      if ((purpose !== 'share-link' && purpose !== 'share-request') || typeof nonce !== 'string' || !isSha256Hex(nonce)) {
        throw invalidParams('invalid scope');
      }
      if (cards.size >= 8192) throw rateLimited();
      const card = createSecret();
      cards.set(hashSecret(card), { session: session.key, subject: actor.accountId, purpose, nonce, expires: now() + 60_000 });
      return { card };
    }
    if (suffix === '/links') {
      if (!sockets.hostStatus(actor.accountId, actor.deviceId).online) throw new AppError('DEVICE_LINK_NOT_CONNECTED', 409, 'enable remote access on this device');
      return service.createLink(actor, {
        providerId: body.providerId, providerLabel: body.providerLabel, deviceName: 'OpenMo', identityCard: body.identityCard,
      });
    }
    if (suffix === '/preview') return service.preview(actor, body.invitation);
    if (suffix === '/requests') return service.createRequest(actor, body.invitation, body.identityCard);
    const revoke = /^\/links\/([a-f0-9]{64})\/revoke$/.exec(suffix);
    if (revoke) return service.revokeLink(actor, revoke[1]);
    const member = /^\/members\/([a-f0-9-]{36})\/(pause|resume|remove)$/.exec(suffix);
    if (member) {
      const result = await service.setMemberStatus(actor, member[1], member[2] as 'pause' | 'resume' | 'remove');
      sockets.invalidate(member[1]);
      return result;
    }
    const leave = /^\/received\/([a-f0-9-]{36})\/leave$/.exec(suffix);
    if (leave) {
      await service.leave(actor, leave[1]);
      sockets.invalidate(leave[1]);
      return {};
    }
    throw notFound();
  }

  async function removeAccount(subject: string) {
    for (const [key, card] of cards) if (card.subject === subject) cards.delete(key);
    limitsByAccount.delete(subject);
    await storage.transaction(async state => {
      const owned = new Set(state.shares.filter(s => s.ownerAccountId === subject).map(s => s.shareId));
      state.shares = state.shares.filter(s => !owned.has(s.shareId));
      for (const share of state.shares) share.members = share.members.filter(m => m.guestKey !== subject);
      state.links = state.links.filter(item => !owned.has(item.shareId));
      state.requests = state.requests.filter(item => !owned.has(item.shareId) && item.guestKey !== subject);
      state.bindings = state.bindings.filter(item => !owned.has(item.resourceId));
    });
  }

  return { request, sockets, removeAccount, close() { clearInterval(sweep); sockets.close(); } };
}
