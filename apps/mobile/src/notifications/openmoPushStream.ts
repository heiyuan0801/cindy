import type { ChatNotificationsNative } from '../../modules/cindy-chat-notifications/src';
import { openMo } from '@/config/openmo';
import { getMobileAuthOwner, isMobileAuthOwnerCurrent } from '@/auth/authOwnerGeneration';
import { notificationRoute, openMoPushScope, reportOpenMoStream } from './openmoPush';

const path = '/api/device-link/push-stream/token';
const rotationMs = 24 * 60 * 60 * 1000;
const ticketPattern = /^omps_[A-Za-z0-9_-]{43}$/;

type Native = Required<Pick<ChatNotificationsNative, 'configureOpenMoStream' | 'stopOpenMoStream'>>;
type Text = { title: string; stopLabel: string; language: string };
type Ticket = { scope: string; base: string; token: string; issuedAt: number; expiresAt: number; language: string };

async function request(base: string, authorization: string, registration?: { scope: string; language: string }) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), registration ? 8000 : 2500);
  try {
    const reply = await fetch(base + path, {
      method: registration ? 'POST' : 'DELETE', redirect: 'error', credentials: 'omit', cache: 'no-store',
      headers: { Authorization: authorization, ...(registration ? {
        'Content-Type': 'application/json', 'Accept-Language': registration.language,
      } : {}) },
      ...(registration ? { body: JSON.stringify({ openmoScope: registration.scope }) } : {}),
      signal: controller.signal,
    });
    if (!reply.ok || reply.redirected || (reply.url && reply.url !== base + path)) return null;
    if (!registration) return true;
    const data = await reply.json() as Record<string, unknown>;
    if (typeof data.token !== 'string' || !ticketPattern.test(data.token) ||
      typeof data.expiresAt !== 'number' || !Number.isSafeInteger(data.expiresAt)) return null;
    return { token: data.token, expiresAt: data.expiresAt };
  } catch { return null; }
  finally { clearTimeout(timer); }
}

function revoke(ticket: Ticket) {
  return request(ticket.base, 'CindyPush ' + ticket.token);
}

export class OpenMoTaskStream {
  private ticket: Ticket | null = null;
  private version = 0;
  private configured = false;
  private paused = false;
  private pending: Promise<void> = Promise.resolve();
  private retryAfter = 0;

  constructor(
    private native: Native,
    private permitted: () => Promise<boolean>,
    private foreground: () => boolean,
    private now: () => number = Date.now,
  ) {}

  state(scope: string, connected: boolean) {
    if (this.ticket?.scope === scope && openMoPushScope() === scope) {
      reportOpenMoStream(scope, connected ? 'online' : 'connecting');
    }
  }

  refresh(copy: Text, force = false): Promise<void> {
    const version = ++this.version;
    const owner = getMobileAuthOwner();
    const scope = openMoPushScope();
    const route = notificationRoute();
    if (this.ticket && scope !== this.ticket.scope) this.detach();
    const current = () => version === this.version && isMobileAuthOwnerCurrent(owner) && scope === openMoPushScope();
    const run = async () => {
      if (!current()) return;
      if (!openMo?.androidPushStream || !scope || !route?.credential || !/^[A-Za-z0-9_-]{16,256}$/.test(route.credential)) {
        if (this.ticket || this.configured) this.detach();
        return;
      }
      if (force) {
        this.paused = true;
        this.detach();
        reportOpenMoStream(scope, 'unavailable');
        return;
      }
      const enabled = await this.permitted().catch(() => false);
      if (!current()) return;
      if (!enabled) {
        if (this.ticket || this.configured) this.detach();
        reportOpenMoStream(scope, 'idle');
        return;
      }
      if (!this.foreground() || this.paused) return;
      const now = this.now();
      if (this.retryAfter > now && this.retryAfter - now <= 60_000) return;
      const saved = this.ticket;
      const renew = !saved || saved.scope !== scope || now < saved.issuedAt || now - saved.issuedAt >= rotationMs ||
        now >= saved.expiresAt - 60000 || saved.language !== copy.language;
      if (renew) {
        if (!saved) reportOpenMoStream(scope, 'connecting');
        const result = await request(route.baseUrl, 'CindyRelay ' + route.credential, { scope, language: copy.language });
        if (!result || result === true) {
          if (current()) {
            this.retryAfter = now + 60_000;
            if (!saved || now >= saved.expiresAt) reportOpenMoStream(scope, 'unavailable');
          }
          return;
        }
        const ticket = { ...result, scope, base: route.baseUrl, issuedAt: now, language: copy.language };
        if (!current() || !this.foreground() || result.expiresAt <= now) {
          await revoke(ticket);
          return;
        }
        this.ticket = ticket;
        this.configured = false;
      }
      const active = this.ticket;
      if (!active || !current() || this.configured || !this.foreground()) return;
      this.retryAfter = 0;
      reportOpenMoStream(scope, 'connecting');
      try {
        await this.native.configureOpenMoStream({ ...copy, base: active.base, scope, token: active.token });
        if (this.ticket === active) this.configured = true;
      } catch {
        if (current()) reportOpenMoStream(scope, 'unavailable');
      }
    };
    this.pending = this.pending.then(run, run);
    return this.pending;
  }

  wake(copy: Text) {
    this.paused = false;
    this.retryAfter = 0;
    return this.refresh(copy);
  }

  private detach(): Promise<void> {
    const ticket = this.ticket;
    this.ticket = null;
    this.configured = false;
    this.retryAfter = 0;
    reportOpenMoStream(null, 'idle');
    return Promise.allSettled([this.native.stopOpenMoStream(), ticket ? revoke(ticket) : undefined]).then(() => undefined);
  }

  stop(): Promise<void> {
    this.version++;
    return this.detach();
  }
}
