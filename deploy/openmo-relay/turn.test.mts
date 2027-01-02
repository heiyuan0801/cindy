import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { openMoTurnOptions, openMoTurnSettings, requireIsolatedTurnNetwork } from './turn.mts';

const url = 'turns:turn.openmo.dev:5349?transport=tcp';
const config = { OPENMO_RELAY_TURN_URL: url };

test('leaves video forwarding disabled without an explicit public endpoint', () => {
  assert.deepEqual(openMoTurnOptions({}), {});
  assert.deepEqual(openMoTurnOptions({ OPENMO_RELAY_TURN_URL: '' }), {});
  assert.deepEqual(openMoTurnOptions({ OPENMO_RELAY_TURN_SOCKET: '/run/openmo-test.sock' }), {});
});

test('accepts a fully qualified TLS endpoint and probes the private socket only', async () => {
  let calls = 0;
  const options = openMoTurnOptions(config, async (socket, timeout) => {
    assert.equal(socket, '/run/openmo-relay-turn.sock');
    assert.equal(timeout, 2000);
    calls++;
  });
  assert.equal(options.turnUrl, url);
  assert.equal(calls, 0);
  assert.ok(options.turnReady);
  assert.equal(await options.turnReady(), true);
  assert.equal(calls, 1);
});

test('coalesces simultaneous checks, fails closed and retries after a failed probe', async () => {
  let calls = 0;
  const socketPath = '/run/openmo-video-eu.sock';
  const options = openMoTurnOptions({ ...config, OPENMO_RELAY_TURN_SOCKET: socketPath }, async socket => {
    assert.equal(socket, socketPath);
    if (++calls === 1) throw new Error('TURN_NOT_READY');
  });
  assert.ok(options.turnReady);
  assert.deepEqual(await Promise.all([options.turnReady(), options.turnReady()]), [false, false]);
  assert.equal(calls, 1);
  assert.equal(await options.turnReady(), true);
  assert.equal(calls, 2);
});

test('rejects malformed TURN addresses without echoing their contents', () => {
  for (const value of [
    'turn:turn.openmo.dev:3478?transport=tcp', 'stun:turn.openmo.dev:3478',
    'turns:turn.openmo.dev:5349?transport=udp', 'turns:turn.openmo.dev:5349',
    'turns://turn.openmo.dev:5349?transport=tcp', 'turns:host:5349?transport=tcp',
    'turns:turn.openmo.dev:0?transport=tcp', 'turns:turn.openmo.dev:65536?transport=tcp',
    'turns:turn.openmo.dev:443/?transport=tcp', 'turns:user@turn.openmo.dev:443?transport=tcp',
    'turns:127.0.0.1:5349?transport=tcp', 'turns:-x.example.org:443?transport=tcp',
    'turns:turn..dev:443?transport=tcp', 'turns:turn.' + 'x'.repeat(64) + ':443?transport=tcp',
    url + '#fragment', url + '&transport=tcp', ' ' + url, url + '\n',
  ]) {
    assert.throws(() => openMoTurnOptions({ OPENMO_RELAY_TURN_URL: value }), { message: 'OPENMO_RELAY_INVALID_TURN_URL' });
  }
});

test('only permits a dedicated Unix socket directly below /run', () => {
  for (const socket of [
    '', 'openmo-media.sock', '/tmp/openmo-media.sock', '/run/docker.sock', '/run/openmo-../media.sock',
    '/run/openmo-media.socket', '/run/openmo-media.sock\0', '/run/openmo-media.sock\n', '/run/openmo-' + 'x'.repeat(100) + '.sock',
  ]) {
    assert.throws(() => openMoTurnOptions({ ...config, OPENMO_RELAY_TURN_SOCKET: socket }), { message: 'OPENMO_RELAY_INVALID_TURN_SOCKET' });
  }
});

test('rejects invalid bandwidth limits and keeps a conservative default', () => {
  assert.deepEqual(openMoTurnSettings(undefined), {
    maxBps: 1_500_000, runDir: '/run/openmo-relay-turn', realm: 'openmo-relay',
  });
  assert.equal(openMoTurnSettings('4194304').maxBps, 4194304);
  for (const value of ['', '0', '-1', '10.5', '0x100', '4194305', '1e6', '1000000\n']) {
    assert.throws(() => openMoTurnSettings(value), { message: 'OPENMO_RELAY_INVALID_TURN_BANDWIDTH' });
  }
});

test('requires an isolated network namespace with only the loopback device', () => {
  const check = (host: string, inside: string, links: string[]) => requireIsolatedTurnNetwork(host, inside, links);
  assert.doesNotThrow(() => check('net:[100]', 'net:[101]', ['lo']));
  assert.throws(() => check('net:[100]', 'net:[100]', ['lo']));
  assert.throws(() => check('', 'net:[101]', ['lo']));
  assert.throws(() => check('net:[100]', '', ['lo']));
  assert.throws(() => check('net:[100]', 'net:[101]', []));
  assert.throws(() => check('net:[100]', 'net:[101]', ['lo', 'eth0']));
});

test('the packaged systemd socket, isolation, relay options and TLS ingress agree', async () => {
  const unit = (name: string) => readFile(new URL('./turn/' + name, import.meta.url), 'utf8');
  const values = (source: string, key: string) => source.split('\n')
    .filter(line => line.startsWith(key + '=')).map(line => line.slice(key.length + 1));
  const [media, proxy, socket, ingress, options] = await Promise.all([
    unit('openmo-relay-turn.service'), unit('openmo-relay-turn-proxy.service'), unit('openmo-relay-turn-proxy.socket'),
    unit('nginx-stream.conf.example'), unit('openmo-relay.conf.example'),
  ]);
  for (const service of [media, proxy]) {
    assert.deepEqual(values(service, 'PrivateNetwork'), ['yes']);
    assert.deepEqual(values(service, 'NoNewPrivileges'), ['yes']);
    assert.deepEqual(values(service, 'LimitCORE'), ['0']);
    assert.deepEqual(values(service, 'ExecStartPre'), ['/usr/bin/node /opt/openmo-relay/serve.mjs turn-check-network']);
  }
  assert.deepEqual(values(proxy, 'JoinsNamespaceOf'), ['openmo-relay-turn.service']);
  assert.deepEqual(values(media, 'RuntimeDirectory'), [openMoTurnSettings(undefined).runDir.slice('/run/'.length)]);
  assert.doesNotMatch(media, /ETURNAL_ETC_DIR=%d/);
  assert.ok(values(media, 'ExecStart')[0].includes('export ETURNAL_ETC_DIR="${CREDENTIALS_DIRECTORY:?}"'));
  assert.deepEqual(values(socket, 'SocketMode'), ['0660']);
  const env = Object.fromEntries(values(options, 'Environment').map(item => {
    const pair = JSON.parse(item) as string;
    const pos = pair.indexOf('=');
    return [pair.slice(0, pos), pair.slice(pos + 1)];
  }));
  assert.equal(openMoTurnOptions(env).turnUrl, url);
  assert.deepEqual(values(socket, 'ListenStream'), [env.OPENMO_RELAY_TURN_SOCKET]);
  assert.equal(ingress.includes('proxy_pass unix:' + env.OPENMO_RELAY_TURN_SOCKET + ';'), true);
  assert.match(ingress, /listen 5349 ssl;/);
  assert.match(ingress, /access_log off;/);
  assert.match(ingress, /ssl_certificate .*\/turn\.openmo\.dev\/fullchain\.pem;/);
});
