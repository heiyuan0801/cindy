import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer, type Socket } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { checkPairedTurn, pairedTurnConfig } from '../turn';

describe('paired TURN configuration', () => {
  it('keeps each deployed authentication realm and rejects unrecognized values', () => {
    const defaults = pairedTurnConfig('fixture');
    expect(defaults).toContain('  realm: "cindy-relay"');
    expect(pairedTurnConfig('fixture', { realm: 'openmo-relay' }))
      .toBe(defaults.replace('realm: "cindy-relay"', 'realm: "openmo-relay"'));
    expect(() => pairedTurnConfig('fixture', JSON.parse('{"realm":"invalid"}'))).toThrow('INVALID_TURN_REALM');
  });

  it('allows an isolated OpenMo runtime and a lower bandwidth ceiling without changing the loopback restrictions', () => {
    const defaults = pairedTurnConfig('fixture');
    const openmo = pairedTurnConfig('fixture', { runDir: '/run/openmo-relay-turn', maxBps: 1_500_000 });
    expect(defaults).toContain('  run_dir: /run/cindy-relay-turn\n  max_bps: 4194304\n');
    expect(openmo).toBe(defaults.replace('/run/cindy-relay-turn', '/run/openmo-relay-turn').replace('4194304', '1500000'));
    expect(openmo).toContain('    - ip: "127.0.0.1"\n      port: 3478\n      transport: tcp');
    expect(openmo).toContain('  relay_ipv4_addr: "127.0.0.2"');
    expect(openmo).toContain('  whitelist_peers: ["127.0.0.2"]');
    expect(openmo).toContain('  blacklist_peers: ["0.0.0.0/0", "::/0"]');
    expect(openmo).toContain('  strict_expiry: true');
  });

  it.each(['', '/', '/run', '/run/..', '/run/./x', '/run/a/b', '/run/a/../b', '/run/a\n  max_bps: 0', '/tmp/turn'])(
    'rejects an unsafe run directory %j', runDir => {
      expect(() => pairedTurnConfig('fixture', { runDir })).toThrow('INVALID_TURN_RUN_DIR');
    },
  );

  it.each([-1, 0, 1.5, 4_194_305, Number.NaN, Number.POSITIVE_INFINITY])('rejects bandwidth limit %s', maxBps => {
    expect(() => pairedTurnConfig('fixture', { maxBps })).toThrow('INVALID_TURN_MAX_BPS');
  });
});

describe('local paired TURN readiness', () => {
  const cleanup: Array<() => Promise<void>> = [];
  afterEach(async () => {
    for (const close of cleanup.splice(0).reverse()) await close();
  });

  async function serve(respond: (request: Buffer, peer: Socket) => void) {
    const folder = await mkdtemp(path.join(os.tmpdir(), 'om-turn-'));
    cleanup.push(() => rm(folder, { recursive: true, force: true }));
    const endpoint = process.platform === 'win32'
      ? '\\\\.\\pipe\\openmo-turn-' + randomUUID()
      : path.join(folder, 't.sock');
    const peers = new Set<Socket>();
    const server = createServer(peer => {
      peers.add(peer);
      peer.once('close', () => peers.delete(peer));
      peer.once('readable', function read() {
        const request = peer.read(20);
        if (request) respond(request, peer);
        else if (!peer.destroyed) peer.once('readable', read);
      });
    });
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(endpoint, resolve);
    });
    cleanup.push(async () => {
      for (const peer of peers) peer.destroy();
      await new Promise<void>(resolve => server.close(() => resolve()));
    });
    return endpoint;
  }

  it('accepts a complete binding response over a local socket', async () => {
    let prefix = '';
    const socket = await serve((request, peer) => {
      prefix = request.subarray(0, 8).toString('hex');
      request.writeUInt16BE(0x0101, 0);
      request.writeUInt16BE(4, 2);
      peer.write(request.subarray(0, 9));
      peer.end(Buffer.concat([request.subarray(9), Buffer.alloc(4)]));
    });
    await expect(checkPairedTurn(socket, 2000)).resolves.toBeUndefined();
    expect(prefix).toBe('000100002112a442');
  });

  it.each(['error', 'cookie', 'transaction', 'unaligned', 'truncated', 'closed'])('rejects %s responses', async kind => {
    const socket = await serve((request, peer) => {
      request.writeUInt16BE(kind === 'error' ? 0x0111 : 0x0101, 0);
      if (kind === 'cookie') request[4] ^= 1;
      if (kind === 'transaction') request[8] ^= 1;
      if (kind === 'unaligned') request.writeUInt16BE(1, 2);
      if (kind === 'truncated') request.writeUInt16BE(4, 2);
      peer.end(kind === 'closed' ? request.subarray(0, 10) : request);
    });
    await expect(checkPairedTurn(socket)).rejects.toThrow('TURN_NOT_READY');
  });

  it('times out a connected but unresponsive local backend', async () => {
    const socket = await serve(() => undefined);
    await expect(checkPairedTurn(socket, 100)).rejects.toThrow('TURN_NOT_READY');
  });

  it.each([0, -1, 1.5, 10001])('rejects invalid timeout %i before opening the socket', async timeout => {
    await expect(checkPairedTurn('', timeout)).rejects.toThrow('INVALID_TURN_TIMEOUT');
  });
});
