import WebSocket from 'ws';
import {
  MAX_FRAME_BYTES, PROTOCOL_VERSION, PROVIDER_SHARE_RELAY_CAPABILITY, ROUTED_KINDS,
  parseProviderShareScope, type Envelope, type ProviderShareEndpoint,
} from '@cindy/device-link-protocol';
import type { ProviderShareActor, StoredProviderShare } from '@cindy/device-link-sharing/provider-shares';
import type { HubLimits } from './hub';

export interface SharingSession {
  actor: ProviderShareActor;
  key: string;
  valid(): boolean;
}

interface Peer extends SharingSession {
  socket: WebSocket;
  ready: boolean;
  enabled: boolean;
  last: number;
}

function address(account: string, device: string) { return account + '/' + device; }

function send(peer: Peer, frame: Envelope, limit: number) {
  if (peer.socket.readyState !== WebSocket.OPEN) return;
  if (peer.socket.bufferedAmount > limit) { peer.socket.close(1013, 'busy'); return; }
  peer.socket.send(JSON.stringify(frame));
}

export class OpenMoShareSockets {
  private readonly connections = new Set<Peer>();
  private readonly counts = new Map<string, number>();
  private readonly active = new Map<string, Peer>();
  private readonly timer: ReturnType<typeof setInterval>;

  constructor(private now: () => number, private limits: HubLimits, private shares: () => StoredProviderShare[]) {
    this.timer = setInterval(() => {
      for (const peer of this.connections) {
        if (!peer.valid() || this.now() - peer.last > (peer.ready ? limits.idleTimeoutMs : limits.helloTimeoutMs)) {
          peer.socket.terminate();
        }
      }
    }, 5000);
    this.timer.unref();
  }

  private online(account: string, device: string) {
    const peer = this.active.get(address(account, device));
    return peer?.valid() && peer.socket.readyState === WebSocket.OPEN ? peer : null;
  }

  hostStatus(account: string, device: string) {
    return { online: this.online(account, device)?.enabled === true, capabilities: [PROVIDER_SHARE_RELAY_CAPABILITY] };
  }

  attach(socket: WebSocket, session: SharingSession) {
    const count = this.counts.get(session.key) ?? 0;
    if (count >= this.limits.maxConnectionsPerDevice || this.connections.size >= 16000 || !session.valid()) {
      return socket.close(4429, 'unavailable');
    }
    this.counts.set(session.key, count + 1);
    const peer = { ...session, socket, ready: false, enabled: false, last: this.now() };
    const key = address(peer.actor.accountId, peer.actor.deviceId);
    this.connections.add(peer);
    socket.on('error', () => socket.terminate());
    socket.on('close', () => {
      this.connections.delete(peer);
      const remaining = (this.counts.get(session.key) ?? 1) - 1;
      if (remaining) this.counts.set(session.key, remaining);
      else this.counts.delete(session.key);
      if (this.active.get(key) === peer) this.active.delete(key);
    });
    socket.on('message', data => {
      if (!session.valid()) return socket.close(4001, 'session ended');
      if (!Buffer.isBuffer(data) || data.length > MAX_FRAME_BYTES) return socket.close(1009, 'invalid frame');
      try {
        const env = JSON.parse(data.toString('utf8')) as Envelope;
        if (env.v !== PROTOCOL_VERSION) return socket.close(4400, 'protocol version mismatch');
        peer.last = this.now();
        const payload = env.payload as Record<string, unknown> | undefined;
        if (!peer.ready) {
          if (env.kind !== 'hello' || !Array.isArray(payload?.capabilities)
            || !payload.capabilities.includes(PROVIDER_SHARE_RELAY_CAPABILITY)) return socket.close(4401, 'hello required');
          this.active.get(key)?.socket.close(4409, 'replaced');
          this.active.set(key, peer);
          peer.enabled = payload.remoteControlEnabled === true;
          peer.ready = true;
          return send(peer, { v: PROTOCOL_VERSION, kind: 'hello-ack', payload: {
            serverProtocolVersion: PROTOCOL_VERSION, deviceId: peer.actor.deviceId, userId: peer.actor.accountId,
            capabilities: [PROVIDER_SHARE_RELAY_CAPABILITY],
          } }, this.limits.maxBufferedBytes);
        }
        if (this.active.get(key) !== peer) return socket.close(4409, 'replaced');
        if (env.kind === 'ping') return send(peer, { v: PROTOCOL_VERSION, kind: 'pong' }, this.limits.maxBufferedBytes);
        if (env.kind === 'presence-set') {
          if (typeof payload?.remoteControlEnabled === 'boolean') peer.enabled = payload.remoteControlEnabled;
          return;
        }
        this.route(peer, env);
      } catch {
        socket.close(1008, 'invalid sharing frame');
      }
    });
  }

  private route(peer: Peer, frame: Envelope) {
    const scope = parseProviderShareScope(frame.providerShare);
    if (!scope || !ROUTED_KINDS.has(frame.kind) || frame.sharedTask !== undefined || frame.deviceShare !== undefined
      || frame.providerShare?.source !== undefined || typeof frame.dst !== 'string' || frame.dst.length > 128
      || (frame.id !== undefined && (typeof frame.id !== 'string' || frame.id.length > 256))) {
      peer.socket.close(1008, 'provider scope required');
      return;
    }
    const share = this.shares().find(item => item.shareId === scope.shareId && item.status === 'active');
    const { accountId, deviceId } = peer.actor;
    const host = share && this.online(share.ownerAccountId, share.hostDeviceId);
    let target: Peer | null = null;
    let source: ProviderShareEndpoint | undefined;
    if (share && host?.enabled && share.ownerAccountId !== accountId && scope.target.role === 'host'
      && frame.dst === share.hostDeviceId) {
      const member = share.members.find(m => m.guestKey === accountId && m.status === 'active');
      if (member) {
        target = host;
        source = { role: 'guest', memberId: member.memberId };
      }
    } else if (share && host?.enabled && host === peer && scope.target.role === 'guest') {
      const id = scope.target.memberId;
      const member = share.members.find(m => m.memberId === id && m.status === 'active');
      if (member) {
        target = this.online(member.guestKey, frame.dst);
        source = { role: 'host' };
      }
    }
    if (!target || !source) {
      return send(peer, { v: PROTOCOL_VERSION, kind: 'relay-error', id: frame.id, providerShare: scope,
        payload: { dst: frame.dst, code: 'DEVICE_OFFLINE', message: 'share unavailable' } }, this.limits.maxBufferedBytes);
    }
    send(target, { v: PROTOCOL_VERSION, kind: frame.kind, id: frame.id, src: deviceId, dst: frame.dst,
      providerShare: { ...scope, source }, payload: frame.payload }, this.limits.maxBufferedBytes);
  }

  invalidate(memberId: string) {
    const share = this.shares().find(s => s.members.some(m => m.memberId === memberId));
    const member = share?.members.find(m => m.memberId === memberId);
    if (!share || !member || member.status === 'active') return;
    const host = this.online(share.ownerAccountId, share.hostDeviceId);
    const hostRole = { role: 'host' } as const;
    const guestRole = { role: 'guest', memberId } as const;
    for (const guest of this.active.values()) {
      if (guest.actor.accountId !== member.guestKey) continue;
      const frame = { v: PROTOCOL_VERSION, kind: 'link-close', payload: { reason: 'revoked' } } as const;
      send(guest, { ...frame, src: share.hostDeviceId, dst: guest.actor.deviceId,
        providerShare: { shareId: share.shareId, source: hostRole, target: guestRole } }, this.limits.maxBufferedBytes);
      if (host) send(host, { ...frame, src: guest.actor.deviceId, dst: share.hostDeviceId,
        providerShare: { shareId: share.shareId, source: guestRole, target: hostRole } }, this.limits.maxBufferedBytes);
    }
  }

  close() {
    clearInterval(this.timer);
    for (const peer of this.connections) peer.socket.close(1001, 'relay stopping');
  }
}
