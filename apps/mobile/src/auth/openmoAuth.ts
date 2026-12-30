import type { MobileUser } from './AuthContext';

const origin = 'https://openmo.dev';
const callback = 'openmo://auth';
const lifetime = 300_000;
const tokenPattern = /^[\x21-\x7e]{1,4096}$/;
const userId = /^[1-9]\d{0,19}$/;

interface Stored {
  subject: string;
  deviceId: string;
  refresh: string;
  deadline: number;
}

interface Session extends Stored {
  access: string;
  expires: number;
  user: MobileUser;
}

interface Ports {
  client: 'openmo-ios' | 'openmo-android';
  fetch: typeof fetch;
  deviceId(): Promise<string>;
  pkce(): Promise<{ codeVerifier: string; codeChallenge: string }>;
  state(): string;
  browser(url: string, redirect: string): Promise<{ type: string; url?: string }>;
  dismiss(): void;
  load(): Promise<string | null>;
  save(value: string | null): Promise<void>;
  changed(user: MobileUser | null, device: string): void;
  cleanup(access: string | null): Promise<void>;
}

export class OpenMoAuthError extends Error {
  constructor(readonly reason: 'cancelled' | 'denied' | 'timeout' | 'invalid' | 'expired' | 'unavailable') {
    super(reason);
  }
}

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new OpenMoAuthError('invalid');
  return value as Record<string, unknown>;
}

function token(value: unknown): string {
  if (typeof value !== 'string' || !tokenPattern.test(value)) throw new OpenMoAuthError('invalid');
  return value;
}

function expiry(seconds: unknown, now: number): number {
  if (typeof seconds !== 'number' || !Number.isSafeInteger(seconds) || seconds < 1 || seconds > 31_536_000) {
    throw new OpenMoAuthError('invalid');
  }
  return now + seconds * 1000;
}

export function openMoUser(value: unknown): MobileUser {
  const { id, sub, email, username, account_status } = object(value);
  if (typeof id !== 'string' || !userId.test(id) || id !== sub) throw new OpenMoAuthError('invalid');
  if (account_status !== 'active') throw new OpenMoAuthError('expired');
  const address = typeof email === 'string' ? email.trim().slice(0, 254) : '';
  const name = typeof username === 'string' ? username.trim().slice(0, 80) : '';
  if (!name && !address) throw new OpenMoAuthError('invalid');
  return { id, passportId: id, name: name || address, email: address || null, avatar: null,
    membershipKind: 'personal', membershipRole: 'owner', orgId: null, orgName: null, orgLogoUrl: null };
}

export function openMoCallback(url: string, state: string): string {
  if (!url.startsWith(callback + '?') || url.includes('#') || url.length > 8192) throw new OpenMoAuthError('invalid');
  const params = new URL(url).searchParams;
  if (!state || params.getAll('state').length !== 1 || params.get('state') !== state ||
      params.has('access_token') || params.has('refresh_token')) throw new OpenMoAuthError('invalid');
  if (params.has('error')) {
    if (params.has('code') || params.getAll('error').length !== 1) throw new OpenMoAuthError('invalid');
    throw new OpenMoAuthError(params.get('error') === 'access_denied' ? 'denied' : 'unavailable');
  }
  if (params.getAll('code').length !== 1) throw new OpenMoAuthError('invalid');
  return token(params.get('code'));
}

export class OpenMoAuth {
  private epoch = 0;
  private device = '';
  private saved: Stored | null = null;
  private current: Session | null = null;
  private refreshing: Promise<string | null> | null = null;
  private pending: { resolve(url: string): void; reject(error: Error): void } | null = null;
  private writes = Promise.resolve();
  private boot?: Promise<void>;
  private authorizing = false;

  constructor(private readonly ports: Ports) {}

  private write(value: Stored | null) {
    const raw = value ? JSON.stringify({ subject: value.subject, deviceId: value.deviceId,
      refresh: value.refresh, deadline: value.deadline }) : null;
    const next = this.writes.then(() => this.ports.save(raw));
    this.writes = next.catch(() => undefined);
    return next;
  }

  private async request(path: '/oauth/token' | '/oauth/revoke' | '/api/v1/mobile/me', fields?: Record<string, string>, access?: string) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12000);
    try {
      const response = await this.ports.fetch(origin + path, {
        method: fields ? 'POST' : 'GET', credentials: 'omit', redirect: 'error', cache: 'no-store',
        signal: controller.signal,
        headers: { Accept: 'application/json', ...(fields ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}),
          ...(access ? { Authorization: 'Bearer ' + access } : {}) },
        body: fields ? new URLSearchParams({ ...fields, client_id: this.ports.client }).toString() : undefined,
      });
      if (response.redirected || (response.url && response.url !== origin + path)) throw new OpenMoAuthError('invalid');
      if (path === '/oauth/revoke') return {};
      if (response.status === 401 || response.status === 403) throw new OpenMoAuthError('expired');
      const payload = object(await response.json());
      if (!response.ok) throw new OpenMoAuthError(payload.error === 'invalid_grant' ? 'expired' : 'unavailable');
      return payload;
    } catch (error) {
      if (error instanceof OpenMoAuthError) throw error;
      throw new OpenMoAuthError(controller.signal.aborted ? 'timeout' : 'unavailable');
    } finally {
      clearTimeout(timer);
    }
  }

  private revoke(refresh: string) {
    return this.request('/oauth/revoke', { token: refresh, token_type_hint: 'refresh_token' }).catch(() => undefined);
  }

  private async exchange(epoch: number, fields: Record<string, string>, prior?: Stored) {
    const now = Date.now();
    const data = await this.request('/oauth/token', { ...fields, device_id: this.device });
    const refresh = token(data.refresh_token);
    try {
      if (epoch !== this.epoch) throw new OpenMoAuthError('cancelled');
      const user = openMoUser(data.user);
      if (data.token_type !== 'Bearer' || (prior && (prior.subject !== user.id || prior.refresh === refresh))) {
        throw new OpenMoAuthError('invalid');
      }
      const session: Session = { subject: user.id, user, deviceId: this.device, refresh,
        deadline: expiry(data.refresh_expires_in, now), access: token(data.access_token), expires: expiry(data.expires_in, now) };
      await this.write(session);
      if (epoch !== this.epoch) throw new OpenMoAuthError('cancelled');
      this.current = this.saved = session;
      this.ports.changed(user, this.device);
      return session.access;
    } catch (error) {
      void this.revoke(refresh);
      throw error;
    }
  }

  restore(): Promise<void> {
    return this.boot ??= this.initialize();
  }

  private async initialize() {
    const epoch = this.epoch;
    this.device = await this.ports.deviceId();
    const raw = await this.ports.load();
    if (epoch !== this.epoch || !raw) return;
    try {
      const { subject, deviceId, refresh, deadline } = object(JSON.parse(raw));
      if (typeof subject !== 'string' || !userId.test(subject) || deviceId !== this.device ||
          typeof deadline !== 'number' || !Number.isSafeInteger(deadline)) throw new OpenMoAuthError('invalid');
      this.saved = { subject, deviceId, refresh: token(refresh), deadline };
    } catch {
      await this.write(null);
      throw new OpenMoAuthError('invalid');
    }
    await this.refresh();
  }

  async login() {
    if (this.authorizing || this.current) throw new OpenMoAuthError('invalid');
    this.authorizing = true;
    try { await this.authorize(); }
    finally { this.authorizing = false; }
  }

  private async authorize() {
    const epoch = ++this.epoch;
    if (!this.device) this.device = await this.ports.deviceId();
    const { codeChallenge, codeVerifier } = await this.ports.pkce();
    if (epoch !== this.epoch) throw new OpenMoAuthError('cancelled');
    const state = this.ports.state();
    const params = new URLSearchParams({ response_type: 'code', client_id: this.ports.client, redirect_uri: callback,
      state, code_challenge: codeChallenge, code_challenge_method: 'S256', scope: 'profile offline_access devices billing:read' });
    const deadline = Date.now() + lifetime;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const result = new Promise<string>((resolve, reject) => {
      this.pending = { resolve, reject };
      timer = setTimeout(() => {
        reject(new OpenMoAuthError('timeout'));
        this.ports.dismiss();
      }, lifetime);
      void this.ports.browser(origin + '/oauth/authorize?' + params.toString(), callback).then(response => {
        if (response.type === 'success' && response.url) resolve(response.url);
        else reject(new OpenMoAuthError('cancelled'));
      }, () => reject(new OpenMoAuthError('unavailable')));
    });
    let url: string;
    try { url = await result; }
    finally {
      clearTimeout(timer);
      this.pending = null;
    }
    if (epoch !== this.epoch) throw new OpenMoAuthError('cancelled');
    if (Date.now() >= deadline) throw new OpenMoAuthError('timeout');
    const code = openMoCallback(url, state);
    await this.exchange(epoch, { grant_type: 'authorization_code', code, code_verifier: codeVerifier, redirect_uri: callback });
  }

  callback(url: string) {
    if (this.pending && url.startsWith(callback + '?')) this.pending.resolve(url);
  }

  cancel() {
    if (this.authorizing && !this.current) {
      ++this.epoch;
      if (!this.pending) void this.write(null).catch(() => undefined);
    }
    if (!this.pending) return;
    this.pending.reject(new OpenMoAuthError('cancelled'));
    this.ports.dismiss();
  }

  access() {
    const current = this.current;
    if (!current) return Promise.resolve(null);
    return current.expires > Date.now() + 30_000 ? Promise.resolve(current.access) : this.refresh();
  }

  refresh(): Promise<string | null> {
    if (this.refreshing) return this.refreshing;
    const prior = this.saved;
    if (!prior) return Promise.resolve(null);
    const epoch = this.epoch;
    const run = async () => {
      try {
        if (prior.deadline <= Date.now()) throw new OpenMoAuthError('expired');
        return await this.exchange(epoch, { grant_type: 'refresh_token', refresh_token: prior.refresh }, prior);
      } catch (error) {
        if (epoch === this.epoch && error instanceof OpenMoAuthError && ['expired', 'invalid'].includes(error.reason)) {
          await this.logout();
        }
        throw error;
      }
    };
    const next = run().finally(() => { if (this.refreshing === next) this.refreshing = null; });
    this.refreshing = next;
    return next;
  }

  async validate() {
    const access = await this.access();
    if (!access || access !== this.current?.access) return;
    try {
      const result = await this.request('/api/v1/mobile/me', undefined, access);
      if (access !== this.current?.access) return;
      const user = openMoUser(result.user);
      if (user.id !== this.current.subject) throw new OpenMoAuthError('invalid');
      this.current.user = user;
      this.ports.changed(user, this.device);
    } catch (error) {
      if (access === this.current?.access && error instanceof OpenMoAuthError && ['expired', 'invalid'].includes(error.reason)) {
        await this.logout();
      }
      throw error;
    }
  }

  async logout() {
    ++this.epoch;
    this.cancel();
    const prior = this.saved;
    const access = this.current?.access ?? null;
    this.saved = this.current = this.refreshing = null;
    const removal = this.write(null);
    const cleanup = this.ports.cleanup(access);
    if (prior) void this.revoke(prior.refresh);
    const results = await Promise.allSettled([cleanup, removal]);
    this.ports.changed(null, this.device);
    if (results.some(result => result.status === 'rejected')) throw new OpenMoAuthError('unavailable');
  }
}
