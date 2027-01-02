import type { ServerResponse } from 'node:http';
import { createSecret, hashSecret } from './credentials';
import { RelayError } from './errors';
import { notificationText, type PushNotice } from './pushDelivery';
import { type PushBinding, PushTokenStore } from './pushStore';

type Event = { id: string; at: number; frame: string };
const lifetime = 7 * 24 * 60 * 60 * 1000;
const retention = 5 * 60 * 1000;
const unauthorized = () => new RelayError('RELAY_CREDENTIAL_INVALID', 'invalid notification stream');
const limited = () => new RelayError('RATE_LIMITED', 'notification stream limit reached');

export class PushStreams {
  private connections = new Map<PushBinding, ServerResponse>();
  private pending = new Map<PushBinding, Event[]>();
  private issued = new Map<string, { at: number; count: number }>();
  private sequence = 0;
  private readonly timer: NodeJS.Timeout;
  private closed = false;

  constructor(private store: PushTokenStore, private now: () => number) {
    this.timer = setInterval(() => {
      this.prune();
      for (const [binding, res] of this.connections) this.write(binding, res, ': keepalive\n\n');
    }, 25_000);
    this.timer.unref();
  }

  async issue(subject: string, deviceId: string, scope: unknown, language: string | undefined, current: () => boolean) {
    if (typeof scope !== 'string' || !/^[a-f0-9]{64}$/.test(scope)) throw new RelayError('BAD_REQUEST', 'invalid notification scope');
    const now = this.now();
    const key = JSON.stringify([subject, deviceId]);
    let rate = this.issued.get(key);
    if (!rate || rate.at > now || now - rate.at >= 60_000) {
      if (!rate && this.issued.size >= 16000) throw limited();
      this.issued.set(key, rate = { at: now, count: 0 });
    }
    if (++rate.count > 6) throw limited();
    const token = 'omps_' + createSecret();
    const digest = hashSecret(token);
    await this.store.upsert(subject, deviceId, {
      platform: 'android', token: digest, locale: /^zh\b/i.test(language ?? '') ? 'zh' : 'en', openmoScope: scope,
    }, () => !this.closed && current(), lifetime);
    this.prune();
    const binding = this.store.byDigest(digest);
    if (!binding || this.closed || !current()) {
      if (binding) await this.remove(subject, deviceId, digest);
      throw unauthorized();
    }
    return { token, expiresAt: binding.expiresAt };
  }

  private resolve(header: string | undefined): PushBinding {
    const token = /^CindyPush (omps_[A-Za-z0-9_-]{43})$/.exec(header ?? '')?.[1];
    const binding = token && this.store.byDigest(hashSecret(token));
    if (!binding || !binding.openmoScope || this.closed) throw unauthorized();
    return binding;
  }

  revoke(header: string | undefined) {
    const row = this.resolve(header);
    return this.remove(row.subject, row.deviceId, row.token);
  }

  async remove(subject: string, deviceId?: string, digest?: string) {
    await this.store.remove(subject, deviceId, digest);
    this.prune();
  }

  targets(subject: string) { return this.store.targets(subject); }
  connected(binding: PushBinding) { return this.connections.has(binding); }

  private write(binding: PushBinding, res: ServerResponse, text: string) {
    if (this.connections.get(binding) !== res) return;
    if (!res.destroyed && !res.writableEnded && this.store.isCurrent(binding) && res.write(text)) return;
    this.connections.delete(binding);
    res.destroy();
  }

  listen(res: ServerResponse, header: string | undefined, query: URLSearchParams, online: (row: PushBinding) => boolean) {
    const binding = this.resolve(header);
    const after = query.get('after');
    if ([...query.keys()].some(k => k !== 'after') || query.getAll('after').length > 1 ||
        (after !== null && !/^[0-9]{1,16}-[0-9]{1,10}$/.test(after))) throw new RelayError('BAD_REQUEST', 'invalid cursor');
    this.prune();
    const previous = this.connections.get(binding);
    if (!previous && (this.connections.size >= 2048 ||
      [...this.connections.keys()].filter(b => b.subject === binding.subject).length >= 4)) throw limited();
    previous?.destroy();
    this.connections.set(binding, res);
    const expiry = setTimeout(() => res.destroy(), Math.max(1, Math.min(lifetime, binding.expiresAt - this.now())));
    expiry.unref();
    res.once('close', () => {
      clearTimeout(expiry);
      if (this.connections.get(binding) === res) this.connections.delete(binding);
    });
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache, no-store',
      'X-Accel-Buffering': 'no', 'X-Content-Type-Options': 'nosniff',
    });
    this.write(binding, res, ': connected\n\n');
    const queue = this.pending.get(binding) ?? [];
    const cursor = queue.findIndex(event => event.id === after);
    if (online(binding)) {
      this.pending.delete(binding);
      return;
    }
    for (const event of queue.slice(cursor + 1)) this.write(binding, res, event.frame);
  }

  notify(binding: PushBinding, notice: PushNotice) {
    if (this.closed || !this.store.isCurrent(binding)) return;
    const at = this.now();
    this.sequence = (this.sequence + 1) % 1_000_000_000;
    const id = at + '-' + this.sequence;
    const data = {
      ...notice, openmoScope: binding.openmoScope,
      collapseId: hashSecret(JSON.stringify([binding.openmoScope, notice.deviceId, notice.sessionId, notice.category])),
      title: 'OpenMo', body: notificationText(binding.locale, notice.category),
    };
    const frame = 'id: ' + id + '\nevent: notification\ndata: ' + JSON.stringify(data) + '\n\n';
    const queue = (this.pending.get(binding) ?? []).filter(event => at >= event.at && at - event.at < retention);
    this.pending.set(binding, [...queue.slice(-15), { id, at, frame }]);
    const res = this.connections.get(binding);
    if (res) this.write(binding, res, frame);
  }

  private prune() {
    const now = this.now();
    for (const [key, rate] of this.issued) if (now < rate.at || now - rate.at >= 60_000) this.issued.delete(key);
    for (const [binding, res] of this.connections) if (!this.store.isCurrent(binding)) {
      this.connections.delete(binding);
      res.destroy();
    }
    for (const [binding, events] of this.pending) {
      while (events[0] && (events[0].at > now || now - events[0].at >= retention)) events.shift();
      if (!events.length || !this.store.isCurrent(binding)) this.pending.delete(binding);
    }
  }

  async sweep() {
    await this.store.sweep();
    this.prune();
  }

  close() {
    this.closed = true;
    clearInterval(this.timer);
    for (const res of this.connections.values()) res.destroy();
    this.connections.clear();
    this.pending.clear();
    this.issued.clear();
    return this.store.flush();
  }
}
