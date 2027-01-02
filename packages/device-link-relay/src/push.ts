import { setTimeout as delay } from 'node:timers/promises';
import type { PushStreams } from './pushStream';
import type { PushDelivery, PushNotice } from './pushDelivery';
import type { PushBinding, PushTokenStore } from './pushStore';

export function accountPushSubject(account: string) { return 'account:' + account; }

export function parseNotice(deviceId: string, input: unknown): { notice: PushNotice; targets?: string[] } | null {
  if (!input || typeof input !== 'object') return null;
  const { category, deepLink, targetDeviceId, targetDeviceIds } = input as Record<string, unknown>;
  if (category !== 'session-done' && category !== 'session-needs-reply' && category !== 'session-error') return null;
  if (typeof deepLink !== 'string' || deepLink.length > 512 || deepLink.includes('#')) return null;
  const match = /^\/sessions\/([^/?]+)\?(.+)$/.exec(deepLink);
  if (!match) return null;
  const query = new URLSearchParams(match[2]);
  if (query.getAll('deviceId').length !== 1 || query.get('deviceId') !== deviceId) return null;
  let sessionId: string;
  try { sessionId = decodeURIComponent(match[1]); } catch { return null; }
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/.test(sessionId)) return null;
  if (targetDeviceId !== undefined && targetDeviceIds !== undefined) return null;
  const targets = targetDeviceId === undefined ? targetDeviceIds : [targetDeviceId];
  if (targets !== undefined && (!Array.isArray(targets) || !targets.length || targets.length > 64 ||
    !targets.every(id => typeof id === 'string' && id.length > 0 && id.length <= 128))) return null;
  return { notice: { category, sessionId, deviceId }, targets };
}

export class RelayPush {
  private windows = new Map<string, { start: number; count: number }>();
  private readonly recent = new Map<string, number>();
  private active = 0;
  private closed = false;

  constructor(readonly tokens: PushTokenStore, readonly delivery: PushDelivery, private now: () => number, readonly streams?: PushStreams) {}

  get enabled() { return this.delivery.configured('ios') || this.delivery.configured('android'); }

  get acceptsNotifications() { return this.enabled || !!this.streams; }

  notify(subject: string, sender: string, input: unknown, online: (id: string) => boolean) {
    if (this.closed || !this.acceptsNotifications) return;
    const data = parseNotice(sender, input);
    if (!data) return;
    const now = this.now();
    let window = this.windows.get(subject);
    if (!window || now < window.start || now - window.start >= 60000) {
      window = { start: now, count: 0 };
      this.windows.set(subject, window);
    }
    if (window.count >= 30) return;
    let counted = false;
    const targets = new Map<string, { binding: PushBinding; stream: boolean }>();
    for (const binding of this.tokens.targets(subject)) {
      if (this.delivery.configured(binding.platform, binding.apnsEnv)) targets.set(binding.deviceId, { binding, stream: false });
    }
    for (const binding of this.streams?.targets(subject) ?? []) {
      if (this.streams?.connected(binding) || !targets.has(binding.deviceId)) targets.set(binding.deviceId, { binding, stream: true });
    }
    for (const { binding, stream } of targets.values()) {
      if ((!stream && this.active >= 96) || sender === binding.deviceId || online(binding.deviceId)
        || (data.targets && !data.targets.includes(binding.deviceId))) continue;
      const key = JSON.stringify([subject, sender, binding.deviceId, data.notice.sessionId, data.notice.category]);
      const last = this.recent.get(key);
      if (last !== undefined && now >= last && now - last < 30000) continue;
      if (!counted) {
        window.count++;
        counted = true;
      }
      this.recent.delete(key);
      if (this.recent.size >= 16384) {
        const first = this.recent.keys().next();
        if (!first.done) this.recent.delete(first.value);
      }
      this.recent.set(key, now);
      if (stream) {
        this.streams?.notify(binding, data.notice);
        continue;
      }
      this.active++;
      void this.send(binding, data.notice, online).catch(() => undefined).finally(() => { this.active--; });
    }
  }

  private async send(binding: PushBinding, notice: PushNotice, online: (id: string) => boolean) {
    for (let attempt = 0; attempt < 3; attempt++) {
      if (attempt) await delay(1000 * 2 ** attempt, undefined, { ref: false });
      if (this.closed || !this.tokens.isCurrent(binding) || online(binding.deviceId)) return;
      const result = await this.delivery.send(binding, notice).catch(() => 'retry');
      if (result === 'invalid') await this.tokens.invalidate(binding);
      if (result !== 'retry') return;
    }
  }

  async sweep() {
    for (const [key, rate] of this.windows) if (this.now() - rate.start >= 60000) this.windows.delete(key);
    const now = this.now();
    for (const [key, sent] of this.recent) if (now < sent || now - sent >= 30000) this.recent.delete(key);
    await Promise.all([this.tokens.sweep(), this.streams?.sweep()]);
  }

  close() {
    this.closed = true;
    this.recent.clear();
    this.windows.clear();
    return Promise.all([this.tokens.flush(), this.streams?.close()]).then(() => undefined);
  }
}
