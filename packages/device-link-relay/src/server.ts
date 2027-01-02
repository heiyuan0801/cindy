import { readFile } from 'node:fs/promises';
import { timingSafeEqual } from 'node:crypto';
import { createServer as createHttpServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { createServer as createHttpsServer } from 'node:https';
import { isIP, type AddressInfo, type Socket } from 'node:net';
import path from 'node:path';
import { PROTOCOL_VERSION, WS_MAX_PAYLOAD_BYTES } from '@cindy/device-link-protocol';
import { WebSocketServer } from 'ws';
import { AGENT_NET_MAX_FRAME_BYTES, AGENT_NET_RELAY_FEATURE, AgentNetHub, DEFAULT_AGENT_NET_LIMITS, type AgentNetLimits } from './agentNet';
import { parseRelayAuthorization } from './credentials';
import { RelayError } from './errors';
import { CLOSE_DEVICE_REMOVED, DEFAULT_HUB_LIMITS, Hub, type HubLimits } from './hub';
import { silentLogger, type RelayLogger } from './logger';
import { BLOB_PATH_PREFIX, DEFAULT_MEDIA_LIMITS, MediaStore, type MediaLimits } from './media';
import { Pairing } from './pairing';
import { normalizeName, RelayStore, type StoredDevice } from './store';
import { RELAY_VERSION } from './version';
import { turnIceConfig } from './turn';
import { createTurnIngress } from './turnIngress';
import { OFFICIAL_ORIGIN, OpenMoDirectory } from './openmo';
import { AppError } from '@cindy/device-link-sharing/errors';
import { openProviderShares } from './openmoProviderShares';
import { serveProviderInvitation } from './openmoSharePage';
import { accountPushSubject, RelayPush } from './push';
import { createPushDelivery, type PushDelivery } from './pushDelivery';
import { PushStreams } from './pushStream';
import { parsePushRegistration, PushTokenStore } from './pushStore';

const API_PREFIX = '/api/device-link';
const WS_PATH = `${API_PREFIX}/ws`;
const SHARE_PATH = API_PREFIX + '/provider-shares';
const AGENT_NET_PATH = `${API_PREFIX}/agent-net`;
const MAX_JSON_BODY_BYTES = 64 * 1024;
const MAX_POLL_WAIT_MS = 25_000;
const POLL_TOKEN_HEADER = 'x-cindy-relay-poll-token';

export interface RelayServerOptions {
  openMoOfficial?: boolean;
  pushDelivery?: PushDelivery;
  pushCleanupToken?: string;
  dataDir: string;
  host?: string;
  port?: number;
  tls?: { cert: string | Buffer; key: string | Buffer };
  publicUrl?: string;
  turnUrl?: string;
  turnReady?: (relayId: string) => Promise<boolean>;
  turnSocket?: string;
  trustProxyHeaders?: boolean;
  media?: Partial<MediaLimits>;
  hub?: Partial<HubLimits>;
  agentNet?: boolean | Partial<AgentNetLimits>;
  now?: () => number;
  logger?: RelayLogger;
  sweepIntervalMs?: number;
  certificateExpiresAt?: () => string | null;
}

export interface RelayServerHandle {
  readonly relayId: string;
  readonly localUrl: string;
  readonly port: number;
  updateTls(tls: { cert: string | Buffer; key: string | Buffer }): void;
  close(options?: { retire?: boolean }): Promise<void>;
}

type Route = (ctx: RequestContext) => Promise<void>;

interface RequestContext {
  req: IncomingMessage;
  res: ServerResponse;
  url: URL;
  params: string[];
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  const text = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': String(Buffer.byteLength(text)),
    'Cache-Control': 'no-store',
  });
  res.end(text);
}

function sendEmpty(res: ServerResponse, status: number): void {
  res.writeHead(status, { 'Cache-Control': 'no-store' });
  res.end();
}

async function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > MAX_JSON_BODY_BYTES) throw new RelayError('PAYLOAD_TOO_LARGE', 'request body is too large');
    chunks.push(chunk as Buffer);
  }
  if (size === 0) return {};
  try {
    const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('not an object');
    return parsed as Record<string, unknown>;
  } catch {
    throw new RelayError('BAD_REQUEST', 'request body must be a JSON object');
  }
}

function headerValue(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

const HOST_PATTERN = /^[A-Za-z0-9.-]+(:\d{1,5})?$|^\[[0-9A-Fa-f:.]+\](:\d{1,5})?$/;

export async function startRelayServer(options: RelayServerOptions): Promise<RelayServerHandle> {
  if (options.openMoOfficial && options.publicUrl !== OFFICIAL_ORIGIN) throw new Error('Invalid OpenMo relay origin');
  const now = options.now ?? Date.now;
  const logger = options.logger ?? silentLogger;
  const host = options.host ?? '127.0.0.1';
  const store = await RelayStore.open(options.dataDir, (error) => {
    logger.error('failed to save relay state', { reason: error instanceof Error ? error.name : 'unknown' });
  });
  const media = new MediaStore(
    path.join(options.dataDir, 'media'),
    store.mediaSigningKey,
    { ...DEFAULT_MEDIA_LIMITS, ...options.media },
    now,
  );
  await media.init();
  const tokens = await PushTokenStore.open(options.dataDir, store.mediaSigningKey, now);
  const delivery = options.pushDelivery ?? createPushDelivery(process.env, provider => logger.warn('push provider unavailable', { provider }));
  const streams = new PushStreams(await PushTokenStore.open(options.dataDir, store.mediaSigningKey, now, 'stream'), now);
  const push = new RelayPush(tokens, delivery, now, streams);
  async function clearNotifications(subject: string, deviceId?: string) {
    await Promise.all([tokens.remove(subject, deviceId), streams.remove(subject, deviceId)]);
  }
  const manualSubject = 'private:' + store.relayId + ':' + store.ownerUserId;
  const hub = new Hub(store, store.ownerUserId, now, logger, { ...DEFAULT_HUB_LIMITS, ...options.hub }, { push, subject: manualSubject });
  const official = options.openMoOfficial
    ? new OpenMoDirectory(now, logger, { ...DEFAULT_HUB_LIMITS, ...options.hub }, push) : null;
  const shares = official ? await openProviderShares(options.dataDir, now, { ...DEFAULT_HUB_LIMITS, ...options.hub }) : null;
  const agentNet = options.agentNet
    ? new AgentNetHub(logger, { ...DEFAULT_AGENT_NET_LIMITS, ...(typeof options.agentNet === 'object' ? options.agentNet : {}) })
    : null;
  const pairing = new Pairing(store, now, (device) => {
    logger.info('device admitted', { platform: device.platform ?? 'unknown' });
    hub.announce(device);
  });
  const publicUrl = options.publicUrl === undefined
    ? undefined
    : (() => {
        let end = options.publicUrl.length;
        while (end > 0 && options.publicUrl.charCodeAt(end - 1) === 47) end -= 1;
        return options.publicUrl.slice(0, end);
      })();

  function externalBase(req: IncomingMessage): string {
    if (publicUrl) return publicUrl;
    const forwardedProto = options.trustProxyHeaders ? headerValue(req.headers['x-forwarded-proto']) : undefined;
    const forwardedHost = options.trustProxyHeaders ? headerValue(req.headers['x-forwarded-host']) : undefined;
    const proto = options.tls ? 'https' : forwardedProto === 'https' ? 'https' : 'http';
    const hostHeader = forwardedHost ?? headerValue(req.headers.host);
    const safeHost = hostHeader && HOST_PATTERN.test(hostHeader) ? hostHeader : `${host}:${boundPort}`;
    return `${proto}://${safeHost}`;
  }

  function pairingSource(req: IncomingMessage): string {
    const remote = req.socket.remoteAddress ?? 'unknown';
    const peer = remote.replace(/^::ffff:/i, '');
    const loopback = peer === '::1' || (isIP(peer) === 4 && peer.startsWith('127.'));
    const forwarded = headerValue(req.headers['x-forwarded-for']);
    return options.trustProxyHeaders && loopback && forwarded && isIP(forwarded) ? forwarded : remote;
  }

  function access(req: IncomingMessage) {
    const credential = parseRelayAuthorization(req.headers.authorization);
    const lease = credential && official?.find(credential);
    if (lease) return { device: lease.device, hub: lease.directory.hub, store: lease.directory, lease, owner: lease.directory.subject };
    const device = credential ? store.findByCredential(credential) : undefined;
    if (!device) throw new RelayError('RELAY_CREDENTIAL_INVALID', 'missing or invalid relay credential');
    return { device, hub, store, lease: null, owner: undefined };
  }

  function authenticate(req: IncomingMessage): StoredDevice { return access(req).device; }

  function shareSession(req: IncomingMessage) {
    const credential = parseRelayAuthorization(req.headers.authorization);
    const lease = credential && official?.find(credential);
    if (!lease) return null;
    return {
      actor: { accountId: lease.directory.subject, deviceId: lease.device.deviceId },
      key: lease.device.credentialHash,
      valid: () => official?.find(credential) === lease,
    };
  }

  function requireOwner(req: IncomingMessage): StoredDevice {
    const device = authenticate(req);
    if (device.role !== 'owner') throw new RelayError('FORBIDDEN', 'only the owner device can manage this relay');
    return device;
  }

  const routes: Array<{ method: string; pattern: RegExp; handler: Route }> = [];
  const route = (method: string, pattern: RegExp, handler: Route) => routes.push({ method, pattern, handler });

  const cleanup = options.pushCleanupToken ?? process.env.OPENMO_RELAY_INTERNAL_TOKEN;
  if (official && cleanup && /^[A-Za-z0-9._~-]{32,256}$/.test(cleanup)) {
    const expected = Buffer.from('Bearer ' + cleanup);
    route('DELETE', /^\/api\/device-link\/openmo\/push-tokens\/([1-9]\d{0,19})$/, async ({ req, res, params }) => {
      const provided = Buffer.from(req.headers.authorization ?? '');
      if (provided.length !== expected.length || !timingSafeEqual(provided, expected)) {
        throw new RelayError('RELAY_CREDENTIAL_INVALID', 'invalid cleanup authorization');
      }
      official.revokeAccount(params[0]);
      await clearNotifications(accountPushSubject(params[0]));
      await shares?.removeAccount(params[0]);
      sendEmpty(res, 204);
    });
  }

  if (official) route('POST', /^\/api\/device-link\/openmo\/enroll$/, async ({ req, res }) => {
    const { previous } = await readJson(req);
    sendJson(res, 200, await official.enroll(req.headers.authorization, previous, pairingSource(req)));
  });

  route('GET', /^\/api\/device-link\/relay\/info$/, async ({ res }) => {
    sendJson(res, 200, {
      relayId: store.relayId,
      name: store.relayName,
      protocolVersion: PROTOCOL_VERSION,
      capabilities: { push: push.enabled, pushStream: true },
      relayVersion: RELAY_VERSION,
      features: ['pairing-v1', 'device-signatures-v1', ...(official ? ['openmo-account-v1', 'openmo-provider-share-v1'] : []), ...(agentNet ? [AGENT_NET_RELAY_FEATURE] : [])],
      ownerPublicKey: store.ownerPublicKey,
    });
  });
  route('POST', /^\/api\/device-link\/relay\/pair$/, async ({ req, res }) => {
    const body = await readJson(req);
    sendJson(res, 200, pairing.submit(body, pairingSource(req)));
  });
  route('GET', /^\/api\/device-link\/relay\/pair\/([0-9a-f-]{36})$/, async ({ req, res, url, params }) => {
    const wait = Math.min(Math.max(Number(url.searchParams.get('wait') ?? 0) * 1000, 0), MAX_POLL_WAIT_MS);
    const disconnected = new AbortController();
    res.once('close', () => disconnected.abort());
    const result = await pairing.poll(
      params[0],
      headerValue(req.headers[POLL_TOKEN_HEADER]),
      Number.isFinite(wait) ? wait : 0,
      disconnected.signal,
    );
    sendJson(res, 200, result);
  });

  route('GET', /^\/api\/device-link\/devices$/, async ({ req, res }) => {
    const { device: self, store, hub } = access(req);
    sendJson(res, 200, { devices: store.list().map((device) => hub.deviceView(device, self.deviceId)) });
  });
  route('PATCH', /^\/api\/device-link\/devices\/([^/]+)$/, async ({ req, res, params }) => {
    const { store, hub } = access(req);
    const body = await readJson(req);
    const deviceId = decodeURIComponent(params[0]);
    if (!store.get(deviceId)) throw new RelayError('NOT_FOUND', 'device not found');
    let customName: string | null = null;
    if (body.name !== null) {
      customName = normalizeName(body.name);
      if (!customName) throw new RelayError('BAD_REQUEST', 'invalid device name');
    }
    const device = store.update(deviceId, { customName })!;
    hub.announce(device);
    sendJson(res, 200, { deviceId, name: device.customName ?? device.reportedName });
  });
  route('DELETE', /^\/api\/device-link\/devices\/([^/]+)$/, async ({ req, res, params }) => {
    const { device: self, lease } = access(req);
    const deviceId = decodeURIComponent(params[0]);
    if (lease) {
      if (self.deviceId !== deviceId) throw new RelayError('FORBIDDEN', 'can only leave this device');
      official!.leave(lease);
      await clearNotifications(accountPushSubject(lease.directory.subject), deviceId);
      sendJson(res, 200, { deviceId, deleted: true });
      return;
    }
    const target = store.get(deviceId);
    if (!target) throw new RelayError('NOT_FOUND', 'device not found');
    if (target.role === 'owner') throw new RelayError('FORBIDDEN', 'the owner device cannot be removed');
    if (self.role !== 'owner' && self.deviceId !== deviceId) {
      throw new RelayError('FORBIDDEN', 'only the owner device can remove other devices');
    }
    store.remove(deviceId);
    hub.disconnectDevice(target, CLOSE_DEVICE_REMOVED, 'device removed');
    agentNet?.disconnectDevice(deviceId);
    await clearNotifications(manualSubject, deviceId);
    logger.info('device removed', { bySelf: self.deviceId === deviceId });
    sendJson(res, 200, { deviceId, deleted: true });
  });

  route('GET', /^\/api\/device-link\/relay\/certs$/, async ({ req, res }) => {
    const { lease } = access(req);
    sendJson(res, 200, lease ? { ownerPublicKey: lease.directory.key.publicKey, certs: lease.directory.list().map(d => d.cert) }
      : { ownerPublicKey: store.ownerPublicKey, certs: store.certificates() });
  });

  route('POST', /^\/api\/device-link\/media\/presign-put$/, async ({ req, res }) => {
    const { owner } = access(req);
    sendJson(res, 200, media.presignPut(await readJson(req), externalBase(req), owner));
  });
  route('POST', /^\/api\/device-link\/media\/presign-get$/, async ({ req, res }) => {
    const { owner } = access(req);
    const body = await readJson(req);
    sendJson(res, 200, await media.presignGet(body.key, externalBase(req), owner));
  });
  route('DELETE', /^\/api\/device-link\/media$/, async ({ req, res }) => {
    const { owner } = access(req);
    const body = await readJson(req);
    await media.delete(body.key, owner);
    sendJson(res, 200, { deleted: true });
  });

  route('GET', /^\/api\/device-link\/ice-servers$/, async ({ req, res }) => {
    const caller = access(req);
    const url = options.turnUrl;
    let ready = true;
    if (url && options.turnReady) {
      try { ready = await options.turnReady(store.relayId); } catch { ready = false; }
      const current = access(req);
      if (current.owner !== caller.owner || current.device.credentialHash !== caller.device.credentialHash) {
        throw new RelayError('RELAY_CREDENTIAL_INVALID', 'device session changed');
      }
    }
    if (!url || ready !== true) {
      throw new RelayError('NOT_FOUND', 'no ICE configuration on this relay');
    }
    const scope = caller.owner ? JSON.stringify([caller.owner, caller.device.deviceId]) : caller.device.deviceId;
    sendJson(res, 200, turnIceConfig(url, store.mediaSigningKey, scope, now()));
  });
  route('POST', /^\/api\/device-link\/push-stream\/token$/, async ({ req, res }) => {
    const { owner, device } = access(req);
    const { openmoScope } = await readJson(req);
    const token = await streams.issue(owner ? accountPushSubject(owner) : manualSubject,
      device.deviceId, openmoScope, req.headers['accept-language'], () => {
        try { return access(req).device.credentialHash === device.credentialHash; } catch { return false; }
      });
    sendJson(res, 200, token);
  });
  route('DELETE', /^\/api\/device-link\/push-stream\/token$/, async ({ req, res }) => {
    if (req.headers.authorization?.startsWith('CindyPush ')) await streams.revoke(req.headers.authorization);
    else {
      const { owner, device } = access(req);
      await streams.remove(owner ? accountPushSubject(owner) : manualSubject, device.deviceId);
    }
    sendEmpty(res, 204);
  });
  route('GET', /^\/api\/device-link\/push-stream$/, async ({ req, res, url }) => {
    streams.listen(res, req.headers.authorization, url.searchParams, row => row.subject === manualSubject
      ? hub.isOnline(row.deviceId)
      : !!official?.isOnline(row.subject.slice('account:'.length), row.deviceId));
  });
  route('PUT', /^\/api\/device-link\/push-token$/, async ({ req, res }) => {
    const { device, owner } = access(req);
    const registration = parsePushRegistration(await readJson(req), req.headers['accept-language']);
    const subject = owner ? accountPushSubject(owner) : manualSubject;
    const configured = delivery.configured(registration.platform, registration.apnsEnv);
    if (configured) {
      await tokens.upsert(subject, device.deviceId, registration, () => access(req).device.credentialHash === device.credentialHash);
    }
    sendJson(res, 200, { accepted: configured, deliveryConfigured: configured });
  });
  route('DELETE', /^\/api\/device-link\/push-token$/, async ({ req, res }) => {
    const { token } = await readJson(req);
    const { device, owner } = access(req);
    if (token !== undefined && (typeof token !== 'string' || !token || token.length > 512)) {
      throw new RelayError('BAD_REQUEST', 'invalid notification token');
    }
    await tokens.remove(owner ? accountPushSubject(owner) : manualSubject, device.deviceId, token);
    sendEmpty(res, 204);
  });
  route('GET', /^\/api\/device-link\/provider-shares$/, async ({ req, res }) => {
    authenticate(req);
    sendJson(res, 200, { shares: [] });
  });

  route('POST', /^\/api\/device-link\/relay\/admin\/join-codes$/, async ({ req, res }) => {
    requireOwner(req);
    sendJson(res, 200, pairing.createJoinCode());
  });
  route('GET', /^\/api\/device-link\/relay\/admin\/pair-requests$/, async ({ req, res }) => {
    requireOwner(req);
    sendJson(res, 200, { requests: pairing.listPending() });
  });
  route('POST', /^\/api\/device-link\/relay\/admin\/pair-requests\/([0-9a-f-]{36})\/(approve|reject)$/, async ({ req, res, params }) => {
    requireOwner(req);
    const approve = params[1] === 'approve';
    const body = approve ? await readJson(req) : {};
    pairing.decide(params[0], approve, body.cert);
    sendJson(res, 200, { requestId: params[0], status: params[1] === 'approve' ? 'approved' : 'rejected' });
  });
  route('GET', /^\/api\/device-link\/relay\/admin\/status$/, async ({ req, res }) => {
    requireOwner(req);
    sendJson(res, 200, {
      relayId: store.relayId,
      name: store.relayName,
      relayVersion: RELAY_VERSION,
      protocolVersion: PROTOCOL_VERSION,
      devices: store.list().length,
      online: hub.onlineCount,
      media: media.stats,
      tls: options.tls ? 'certificate' : 'none',
      certificateExpiresAt: options.certificateExpiresAt?.() ?? null,
    });
  });

  async function handleRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
    let url: URL;
    try {
      url = new URL(req.url ?? '/', 'http://relay.invalid');
    } catch {
      res.setHeader('Connection', 'close');
      sendJson(res, 400, { error: { code: 'BAD_REQUEST', message: 'invalid request target' } });
      return;
    }
    try {
      if (req.headers.authorization?.startsWith('CindyPush ') &&
        !(req.method === 'GET' && url.pathname === API_PREFIX + '/push-stream') &&
        !(req.method === 'DELETE' && url.pathname === API_PREFIX + '/push-stream/token')) {
        throw new RelayError('RELAY_CREDENTIAL_INVALID', 'invalid notification stream');
      }
      if (shares && req.method === 'GET' && url.pathname === '/provider-share/join' && !url.search) {
        return serveProviderInvitation(res);
      }
      if (shares && (url.pathname === SHARE_PATH || url.pathname.startsWith(SHARE_PATH + '/'))) {
        const session = shareSession(req);
        if (!session) throw new RelayError('RELAY_CREDENTIAL_INVALID', 'account session required');
        const body = req.method === 'POST' ? await readJson(req) : {};
        const result = await shares.request(session, req.method ?? '', url.pathname.slice(SHARE_PATH.length), body);
        if (!session.valid()) throw new RelayError('RELAY_CREDENTIAL_INVALID', 'session expired');
        return sendJson(res, 200, result);
      }
      if (url.pathname.startsWith(BLOB_PATH_PREFIX)) {
        await media.handleBlobRequest(req, res, url);
        return;
      }
      if (!url.pathname.startsWith(`${API_PREFIX}/`)) throw new RelayError('NOT_FOUND', 'not found');
      for (const entry of routes) {
        const match = entry.pattern.exec(url.pathname);
        if (!match) continue;
        if (entry.method !== req.method) continue;
        await entry.handler({ req, res, url, params: match.slice(1) });
        return;
      }
      const pathExists = routes.some((entry) => entry.pattern.test(url.pathname));
      throw pathExists ? new RelayError('BAD_REQUEST', 'method not allowed') : new RelayError('NOT_FOUND', 'not found');
    } catch (error) {
      if (error instanceof AppError && !res.headersSent) {
        return sendJson(res, error.statusCode, { error: { code: error.code, message: error.code } });
      }
      const relayError =
        error instanceof RelayError ? error : new RelayError('INTERNAL', 'internal relay error');
      if (!(error instanceof RelayError)) logger.error('request failed', { path: url.pathname.split('/').slice(0, 4).join('/') });
      if (res.headersSent) {
        res.destroy();
        return;
      }
      if (req.method === 'PUT' && !req.complete) res.setHeader('Connection', 'close');
      sendJson(res, relayError.status, { error: { code: relayError.code, message: relayError.message } });
    }
  }

  const server: Server = options.tls && !options.turnSocket
    ? createHttpsServer({ cert: options.tls.cert, key: options.tls.key }, (req, res) => void handleRequest(req, res))
    : createHttpServer((req, res) => void handleRequest(req, res));
  server.requestTimeout = 0;
  server.headersTimeout = 30_000;
  const ingress = options.tls && options.turnSocket ? createTurnIngress(options.tls, server, options.turnSocket) : null;
  const listener = ingress?.server ?? server;

  const wss = new WebSocketServer({ noServer: true, maxPayload: WS_MAX_PAYLOAD_BYTES });
  const agentNetWss = new WebSocketServer({ noServer: true, maxPayload: AGENT_NET_MAX_FRAME_BYTES });
  server.on('upgrade', (req: IncomingMessage, socket: Socket, head: Buffer) => {
    socket.on('error', () => undefined);
    let url: URL;
    try {
      url = new URL(req.url ?? '/', 'http://relay.invalid');
    } catch {
      socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
      return;
    }
    if (req.headers.authorization?.startsWith('CindyPush ')) {
      socket.end('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
      return;
    }
    if (shares && url.pathname === SHARE_PATH + '/ws') {
      const session = shareSession(req);
      if (!session) {
        socket.end('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
        return;
      }
      wss.handleUpgrade(req, socket, head, ws => shares.sockets.attach(ws, session));
      return;
    }
    const credential = parseRelayAuthorization(req.headers.authorization);
    const lease = credential && url.pathname === WS_PATH && official?.find(credential);
    if (lease) {
      wss.handleUpgrade(req, socket, head, ws => lease.directory.hub.attach(ws, lease.device,
        () => official!.find(credential) === lease));
      return;
    }
    const device = credential ? store.findByCredential(credential) : undefined;
    const known = url.pathname === WS_PATH || (agentNet !== null && url.pathname === AGENT_NET_PATH);
    if (!known || !device) {
      const status = !known ? '404 Not Found' : '401 Unauthorized';
      socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
      return;
    }
    if (url.pathname === AGENT_NET_PATH && agentNet) {
      agentNetWss.handleUpgrade(req, socket, head, (ws) => agentNet.attach(ws, device));
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => hub.attach(ws, device));
  });

  let boundPort = 0;
  await new Promise<void>((resolve, reject) => {
    listener.once('error', reject);
    listener.listen(options.port ?? 0, host, () => {
      listener.off('error', reject);
      resolve();
    });
  });
  boundPort = (listener.address() as AddressInfo).port;

  const sweepTimer = setInterval(() => {
    void media.sweep().catch(() => logger.warn('media sweep failed'));
    void push.sweep().catch(() => logger.warn('notification cleanup failed'));
  }, options.sweepIntervalMs ?? 10 * 60 * 1000);
  sweepTimer.unref?.();

  const scheme = options.tls ? 'https' : 'http';
  const urlHost = host.includes(':') ? `[${host}]` : host;
  logger.info('relay listening', { port: boundPort, tls: Boolean(options.tls) });

  let closing: Promise<void> | null = null;
  return {
    relayId: store.relayId,
    localUrl: `${scheme}://${urlHost}:${boundPort}`,
    port: boundPort,
    updateTls(tls) {
      if (!options.tls) throw new Error('relay is not serving HTTPS');
      (listener as import('node:tls').Server).setSecureContext({ cert: tls.cert, key: tls.key });
      logger.info('certificate updated');
    },
    close(closeOptions) {
      closing ??= (async () => {
        clearInterval(sweepTimer);
        shares?.close();
        official?.close();
        await push.close();
        pairing.wakeAll();
        if (closeOptions?.retire) hub.closeAll(CLOSE_DEVICE_REMOVED, 'relay retired');
        else hub.closeAll(1001, 'relay shutting down');
        agentNet?.closeAll(closeOptions?.retire ? CLOSE_DEVICE_REMOVED : 1001, 'relay shutting down');
        await new Promise<void>((resolve) => {
          wss.close(() => resolve());
        });
        await new Promise<void>((resolve) => {
          agentNetWss.close(() => resolve());
        });
        await new Promise<void>((resolve) => {
          listener.close(() => resolve());
          ingress?.closeConnections();
          server.closeAllConnections?.();
        });
        await store.flush();
      })();
      return closing;
    },
  };
}

export async function readTlsFiles(certPath: string, keyPath: string): Promise<{ cert: Buffer; key: Buffer }> {
  const [cert, key] = await Promise.all([readFile(certPath), readFile(keyPath)]);
  return { cert, key };
}
