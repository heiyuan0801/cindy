import { createRelaySigningKey, verifyRelayDeviceCert, type RelayAuthCrypto } from './selfHostedRelayAuth.js';

export const OPENMO_RELAY_ORIGIN = 'https://relay.openmo.dev';
const WEBSITE = 'https://openmo.dev';
const API = OPENMO_RELAY_ORIGIN + '/api/device-link';

export interface OpenMoRelayLease {
  accountId: string;
  deviceId: string;
  ownerPublicKey: string;
  relayId: string;
  credential: string;
  seed: string;
}

interface Identity {
  accountId: string;
  deviceId: string;
  access(): Promise<string | null>;
}

interface Ports {
  crypto: RelayAuthCrypto;
  fetch: typeof fetch;
  changed(lease: OpenMoRelayLease | null): void;
  onUnavailable?(stage: 'access' | 'ticket' | 'enroll'): void;
}

interface State {
  identity: Identity;
  key: ReturnType<typeof createRelaySigningKey>;
  lease?: OpenMoRelayLease;
  controller?: AbortController;
  refresh?: ReturnType<typeof setTimeout>;
  expiry?: ReturnType<typeof setTimeout>;
  renewAt: number;
  failures: number;
}

export class OpenMoRelaySession {
  private state?: State;

  constructor(private ports: Ports) {}

  select(identity: Identity | null) {
    const last = this.state;
    if (last && identity && identity.accountId === last.identity.accountId && identity.deviceId === last.identity.deviceId) {
      last.identity = identity;
      this.resume();
      return;
    }
    if (last) {
      this.state = undefined;
      last.controller?.abort();
      clearTimeout(last.refresh);
      clearTimeout(last.expiry);
      if (last.lease) {
        this.ports.changed(null);
        void this.release(last.lease);
      }
    }
    if (!identity) return;
    this.state = { identity, key: createRelaySigningKey(this.ports.crypto), failures: 0, renewAt: 0 };
    this.resume();
  }

  resume() {
    const state = this.state;
    if (!state || state.controller) return;
    const remaining = state.renewAt - Date.now();
    if (remaining > 0) {
      if (state.refresh === undefined) {
        state.refresh = setTimeout(() => {
          if (this.state !== state) return;
          state.refresh = undefined;
          this.resume();
        }, Math.min(remaining, 360000));
        state.refresh.unref?.();
      }
      return;
    }
    clearTimeout(state.refresh);
    state.refresh = undefined;
    void this.enroll(state);
  }

  private async release(lease: OpenMoRelayLease) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    try {
      await this.ports.fetch(API + '/devices/' + encodeURIComponent(lease.deviceId), {
        method: 'DELETE', headers: { Authorization: 'CindyRelay ' + lease.credential },
        credentials: 'omit', redirect: 'error', signal: controller.signal,
      });
    } catch {
    } finally {
      clearTimeout(timer);
    }
  }

  private async post(url: string, token: string, body: Record<string, string>, signal: AbortSignal) {
    const res = await this.ports.fetch(url, {
      method: 'POST', redirect: 'error', cache: 'no-store', credentials: 'omit', signal,
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token, Accept: 'application/json' },
      body: JSON.stringify(body),
    });
    if (res.redirected || (res.url && res.url !== url) || !res.ok) throw new Error('RELAY_UNAVAILABLE');
    return await res.json() as Record<string, unknown>;
  }

  private async enroll(state: State) {
    const controller = new AbortController();
    state.controller = controller;
    const timeout = setTimeout(() => controller.abort(), 20000);
    const { identity, key } = state;
    const { accountId, deviceId } = identity;
    let stage: 'access' | 'ticket' | 'enroll' = 'access';
    try {
      const token = await identity.access();
      if (this.state !== state || !token || controller.signal.aborted) throw new Error('ACCOUNT_CHANGED');
      stage = 'ticket';
      const grant = await this.post(WEBSITE + '/api/v1/relay/ticket', token, {
        device_id: deviceId, public_key: key.publicKey,
      }, controller.signal);
      if (this.state !== state || controller.signal.aborted || grant.account_id !== accountId ||
          grant.audience !== OPENMO_RELAY_ORIGIN || typeof grant.ticket !== 'string' ||
          !/^omrt_[A-Za-z0-9_-]{43}$/.test(grant.ticket)) throw new Error('INVALID_RELAY_GRANT');
      stage = 'enroll';
      const started = Date.now();
      const { relayId, ownerPublicKey, credential, certificate, expiresIn, accountId: subject } =
        await this.post(API + '/openmo/enroll', grant.ticket, state.lease ? { previous: state.lease.credential } : {}, controller.signal);
      if (subject !== accountId || typeof relayId !== 'string' || !/^[0-9a-f-]{36}$/.test(relayId) ||
          typeof ownerPublicKey !== 'string' || typeof credential !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(credential) ||
          typeof expiresIn !== 'number' || !Number.isSafeInteger(expiresIn) || expiresIn < 60 || expiresIn > 600) {
        throw new Error('INVALID_RELAY_SESSION');
      }
      const cert = verifyRelayDeviceCert(this.ports.crypto, ownerPublicKey, relayId, certificate);
      if (cert?.role !== 'member' || cert.deviceId !== deviceId || cert.publicKey !== key.publicKey) {
        throw new Error('INVALID_RELAY_CERTIFICATE');
      }
      const next = { accountId, deviceId, relayId, ownerPublicKey, credential, seed: key.seed };
      if (this.state !== state) {
        void this.release(next);
        return;
      }
      const ttl = started + expiresIn * 1000 - Date.now();
      if (ttl <= 0 || controller.signal.aborted) throw new Error('EXPIRED_RELAY_SESSION');
      clearTimeout(state.expiry);
      state.expiry = setTimeout(() => {
        if (this.state !== state || state.lease !== next) return;
        state.lease = undefined;
        if (!state.failures) state.renewAt = 0;
        this.ports.changed(null);
        if (this.state === state) this.resume();
      }, ttl);
      state.expiry.unref?.();
      state.renewAt = started + expiresIn * 600;
      state.failures = 0;
      const previous = state.lease;
      state.lease = next;
      if (previous?.credential !== credential || previous.relayId !== relayId || previous.ownerPublicKey !== ownerPublicKey) {
        this.ports.changed(next);
      }
    } catch {
      state.renewAt = Date.now() + Math.min(60000, 3000 * 2 ** Math.min(state.failures++, 5));
      if (state === this.state && state.failures === 1) this.ports.onUnavailable?.(stage);
    } finally {
      clearTimeout(timeout);
      state.controller = undefined;
      if (state === this.state) this.resume();
    }
  }
}
