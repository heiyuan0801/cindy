import { randomUUID } from 'node:crypto';
import { nodeRelayAuthCrypto as crypto } from '@cindy/device-link/node-relay-crypto';
import { createRelaySigningKey, isRelayPublicKey, issueRelayDeviceCert } from '@cindy/device-link/relay-auth';
import { createDeviceCredential, hashSecret } from './credentials';
import { RelayError } from './errors';
import { Hub, type HubLimits } from './hub';
import type { RelayLogger } from './logger';
import { accountPushSubject, type RelayPush } from './push';
import { DEVICE_ID_PATTERN, type StoredDevice } from './store';

export const OFFICIAL_ORIGIN = 'https://relay.openmo.dev';
const REDEEM = 'https://openmo.dev/api/v1/relay/redeem';
const TTL = 300_000;

class Directory {
  readonly id = randomUUID();
  readonly key = createRelaySigningKey(crypto);
  readonly devices = new Map<string, StoredDevice>();
  readonly hub: Hub;

  constructor(readonly subject: string, now: () => number, logger: RelayLogger, limits: HubLimits, push: RelayPush) {
    this.hub = new Hub(this, subject, now, logger, limits, { push, subject: accountPushSubject(subject) });
  }

  get(id: string) { return this.devices.get(id); }
  list() { return [...this.devices.values()]; }
  update(id: string, patch: Partial<StoredDevice>) {
    const device = this.get(id);
    if (device) Object.assign(device, patch);
    return device;
  }
}

interface Lease {
  directory: Directory;
  device: StoredDevice;
  deadline: number;
}

function invalid(): never {
  throw new RelayError('RELAY_CREDENTIAL_INVALID', 'invalid or expired relay ticket');
}

async function redeem(ticket: string) {
  const res = await fetch(REDEEM, {
    method: 'POST', headers: { Authorization: 'Bearer ' + ticket, Accept: 'application/json' },
    signal: AbortSignal.timeout(8000), redirect: 'error', credentials: 'omit', cache: 'no-store',
  });
  if (!res.ok || res.redirected) {
    void res.body?.cancel().catch(() => undefined);
    if (res.status === 401 || res.status === 403) invalid();
    throw new RelayError('INTERNAL', 'account service unavailable');
  }
  const grant = await res.json() as Record<string, unknown>;
  const { account_id: subject, device_id: deviceId, public_key: publicKey } = grant;
  if (grant.audience !== OFFICIAL_ORIGIN || typeof subject !== 'string' || !/^[1-9]\d{0,19}$/.test(subject)
    || typeof deviceId !== 'string' || !DEVICE_ID_PATTERN.test(deviceId) || !isRelayPublicKey(publicKey)) invalid();
  return { subject, deviceId, publicKey };
}

export class OpenMoDirectory {
  private readonly accounts = new Map<string, Directory>();
  private readonly leases = new Map<string, Lease>();
  private readonly sources = new Map<string, { start: number; count: number }>();
  private pending = 0;
  private closed = false;
  private readonly timer: ReturnType<typeof setInterval>;

  constructor(private now: () => number, private logger: RelayLogger, private limits: HubLimits, private push: RelayPush) {
    this.timer = setInterval(() => this.sweep(), 5000);
    this.timer.unref();
  }

  isOnline(subject: string, deviceId: string) {
    return this.accounts.get(subject)?.hub.isOnline(deviceId) === true;
  }

  find(credential: string): Lease | undefined {
    const lease = this.leases.get(hashSecret(credential));
    if (lease && lease.deadline > this.now()) return lease;
    if (lease) this.leave(lease);
  }

  async enroll(header: string | undefined, previous: unknown, source: string) {
    const ticket = /^Bearer (omrt_[A-Za-z0-9_-]{43})$/.exec(header ?? '')?.[1];
    if (!ticket) invalid();
    const now = this.now();
    let rate = this.sources.get(source);
    if (!rate || now - rate.start >= 60_000) {
      if (this.sources.size >= 10000) throw new RelayError('RATE_LIMITED', 'too many sources');
      rate = { start: now, count: 0 };
      this.sources.set(source, rate);
    }
    if (++rate.count > 120 || this.pending >= 64) throw new RelayError('RATE_LIMITED', 'too many device requests');
    this.pending++;
    const { subject, deviceId, publicKey } = await redeem(ticket).finally(() => { this.pending--; });
    if (this.closed) invalid();
    let directory = this.accounts.get(subject);
    const existing = directory?.get(deviceId);
    const prior = existing && this.leases.get(existing.credentialHash);
    const deadline = this.now() + TTL;
    if (prior && prior.deadline > this.now() && typeof previous === 'string' &&
        hashSecret(previous) === prior.device.credentialHash && prior.device.cert.publicKey === publicKey) {
      prior.deadline = deadline;
      return this.result(prior, previous);
    }
    if (!existing && (this.leases.size >= 16000 || (directory?.devices.size ?? 0) >= 32)) {
      throw new RelayError('QUOTA_EXCEEDED', 'device limit reached');
    }
    if (!directory) {
      directory = new Directory(subject, this.now, this.logger, this.limits, this.push);
      this.accounts.set(subject, directory);
    }
    if (prior) {
      this.leases.delete(prior.device.credentialHash);
      directory.hub.disconnectDevice(prior.device, 4409, 'new device session');
    }
    const { credential, credentialHash } = createDeviceCredential();
    const cert = issueRelayDeviceCert(crypto, directory.key.seed, {
      relayId: directory.id, deviceId, publicKey, role: 'member', issuedAt: this.now(),
    });
    const device: StoredDevice = {
      deviceId, cert, credentialHash, role: 'member', reportedName: 'OpenMo', customName: existing?.customName ?? null,
      pairedAt: this.now(), platform: null, appVersion: null, lastSeenAt: null, deviceInfo: null,
    };
    const lease = { directory, device, deadline };
    directory.devices.set(deviceId, device);
    this.leases.set(credentialHash, lease);
    return this.result(lease, credential);
  }

  private result({ directory, device }: Lease, credential: string) {
    return { accountId: directory.subject, relayId: directory.id, ownerPublicKey: directory.key.publicKey,
      credential, certificate: device.cert, expiresIn: TTL / 1000 };
  }

  leave(lease: Lease) {
    const { directory, device } = lease;
    if (!this.leases.delete(device.credentialHash)) return;
    directory.devices.delete(device.deviceId);
    directory.hub.disconnectDevice(device, 4001, 'session ended');
    if (!directory.devices.size) {
      this.accounts.delete(directory.subject);
      directory.hub.closeAll(1001, 'empty directory');
    }
  }

  revokeAccount(subject: string) {
    const directory = this.accounts.get(subject);
    if (!directory) return;
    for (const device of directory.list()) {
      const lease = this.leases.get(device.credentialHash);
      if (lease) this.leave(lease);
    }
  }

  private sweep() {
    for (const lease of this.leases.values()) if (lease.deadline <= this.now()) this.leave(lease);
    for (const [ip, rate] of this.sources) if (this.now() - rate.start >= 60_000) this.sources.delete(ip);
  }

  close() {
    this.closed = true;
    clearInterval(this.timer);
    for (const directory of this.accounts.values()) directory.hub.closeAll(1001, 'relay shutting down');
    this.accounts.clear();
    this.leases.clear();
  }
}
