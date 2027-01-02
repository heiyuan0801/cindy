import { createHmac, randomBytes } from 'node:crypto';
import { connect } from 'node:net';
import { REMOTE_DESKTOP_ICE_SERVERS } from '@cindy/device-link';

export function turnSecret(mediaKey: string): string {
  return createHmac('sha256', mediaKey).update('cindy/paired-turn/v1').digest('hex');
}

export function turnIceConfig(url: string, mediaKey: string, deviceId: string, now: number) {
  const secret = turnSecret(mediaKey);
  const expires = (Math.floor(now / 300_000) + 12) * 300;
  const tag = createHmac('sha256', secret).update(deviceId).digest('hex').slice(0, 24);
  const username = expires + ':' + tag;
  const credential = createHmac('sha1', secret).update(username).digest('base64');
  return {
    iceServers: [{ urls: [...REMOTE_DESKTOP_ICE_SERVERS.map(s => s.urls), url], username, credential }],
    expiresAt: new Date(expires * 1000).toISOString(),
  };
}

export function pairedTurnConfig(mediaKey: string, options: {
  runDir?: string; maxBps?: number; realm?: 'cindy-relay' | 'openmo-relay';
} = {}): string {
  const { runDir = '/run/cindy-relay-turn', maxBps = 4194304, realm = 'cindy-relay' } = options;
  if (realm !== 'cindy-relay' && realm !== 'openmo-relay') throw new Error('INVALID_TURN_REALM');
  if (typeof runDir !== 'string' || !/^\/run\/[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/.test(runDir)) {
    throw new Error('INVALID_TURN_RUN_DIR');
  }
  if (!Number.isSafeInteger(maxBps) || maxBps < 1 || maxBps > 4194304) throw new Error('INVALID_TURN_MAX_BPS');
  return `eturnal:
  secret: "${turnSecret(mediaKey)}"
  realm: "${realm}"
  listen:
    - ip: "127.0.0.1"
      port: 3478
      transport: tcp
  relay_ipv4_addr: "127.0.0.2"
  relay_min_port: 52000
  relay_max_port: 52063
  whitelist_peers: ["127.0.0.2"]
  blacklist_peers: ["0.0.0.0/0", "::/0"]
  strict_expiry: true
  run_dir: ${runDir}
  max_bps: ${maxBps}
  max_permissions: 8
  log_dir: stdout
  log_level: critical
  modules: {}
`;
}

export async function checkPairedTurn(socketPath: string, timeoutMs = 10_000): Promise<void> {
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 10_000) throw new Error('INVALID_TURN_TIMEOUT');
  const request = Buffer.alloc(20);
  request.writeUInt16BE(1);
  request.writeUInt32BE(0x2112a442, 4);
  randomBytes(12).copy(request, 8);
  const socket = connect(socketPath);
  let deadline: ReturnType<typeof setTimeout> | undefined;
  try {
    await new Promise<void>((resolve, reject) => {
      const fail = () => reject(new Error('TURN_NOT_READY'));
      socket.once('error', fail);
      socket.once('close', fail);
      deadline = setTimeout(fail, timeoutMs);
      socket.once('connect', () => socket.write(request));
      const header = Buffer.alloc(20);
      let received = 0;
      socket.on('data', (chunk: Buffer) => {
        if (received < header.length) chunk.copy(header, received);
        received += chunk.length;
        if (received < header.length) return;
        const length = header.readUInt16BE(2);
        if (length % 4 !== 0 || header.readUInt16BE() !== 0x101 || !header.subarray(4).equals(request.subarray(4))) return fail();
        if (received >= header.length + length) resolve();
      });
    });
  } finally {
    clearTimeout(deadline);
    socket.destroy();
  }
}
