import { randomUUID } from 'node:crypto';
import { mkdir, readFile, realpath, unlink, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, sep } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import { buildRelayJoinLink } from '../../packages/device-link/src/selfHostedRelay.ts';
import { createRelayPairSecret, createRelaySigningKey, issueRelayDeviceCert, verifyRelayPairProof } from '../../packages/device-link/src/selfHostedRelayAuth.ts';
import { nodeRelayAuthCrypto as crypto } from '../../packages/device-link/src/nodeRelayCrypto.ts';
import { createDeviceCredential } from '../../packages/device-link-relay/src/credentials.ts';
import { DEVICE_ID_PATTERN, initializeRelay } from '../../packages/device-link-relay/src/store.ts';

interface Owner {
  base: string;
  relayId: string;
  publicKey: string;
  seed: string;
  credential: string;
}

interface Pending {
  deviceId: string;
  requestId: string;
  publicKey: string;
  proof: string;
  verifyCode: string;
  replacesExisting: boolean;
}

async function main() {
  process.umask(0o077);
  const [action, arg, userId] = process.argv.slice(2);
  const home = await realpath(homedir());
  const repo = await realpath(fileURLToPath(new URL('../../', import.meta.url)));
  const dir = join(home, '.openmo-relay');
  if (dir === repo || dir.startsWith(repo + sep)) throw new Error();
  const file = join(dir, 'owner.json');
  const save = (path: string, text: string) => writeFile(path, text, { mode: 0o600, flag: 'wx' });
  if (action === 'init') {
    const url = new URL(arg);
    if (arg !== url.origin || url.protocol !== 'https:' || !userId || userId.length > 128) throw new Error();
    await mkdir(dir, { mode: 0o700 });
    const relayId = randomUUID(), deviceId = randomUUID();
    const { credential, credentialHash } = createDeviceCredential();
    const { seed, publicKey } = createRelaySigningKey(crypto);
    const owner: Owner = { base: url.origin, relayId, publicKey, seed, credential };
    await save(file, JSON.stringify(owner));
    await initializeRelay({
      dataDir: join(dir, 'initial'), name: 'OpenMo', ownerUserId: userId,
      ownerDeviceName: 'OpenMo Admin', ownerDeviceId: deviceId, ownerCredentialHash: credentialHash,
      relayId, ownerPublicKey: publicKey,
      ownerCert: issueRelayDeviceCert(crypto, seed, { deviceId, relayId, publicKey, role: 'owner', issuedAt: Date.now() }),
    });
    console.log('Initialized. Transfer only initial/relay-state.json.');
    return;
  }
  if (await realpath(dir) !== dir) throw new Error();
  const owner: Owner = JSON.parse(await readFile(file, 'utf8'));
  const { base, relayId, publicKey, seed, credential } = owner;
  if (new URL(base).origin !== base || !base.startsWith('https://')) throw new Error();
  async function api<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
    const res = await fetch(base + '/api/device-link' + path, {
      method, redirect: 'error', signal: AbortSignal.timeout(12000),
      headers: path === '/relay/info' ? {} : { Authorization: 'CindyRelay ' + credential, 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (!res.ok) throw new Error();
    return await res.json() as T;
  }
  const info = await api<{ relayId: string; ownerPublicKey: string }>('/relay/info');
  if (info.relayId !== relayId || info.ownerPublicKey !== publicKey) throw new Error();
  if (action === 'revoke' && DEVICE_ID_PATTERN.test(arg ?? '')) {
    await api('/devices/' + encodeURIComponent(arg), 'DELETE');
    console.log('Device revoked.');
    return;
  }
  if (action !== 'invite' || (arg !== 'cindy' && arg !== 'cindycn' && arg !== 'cindydev' && arg !== 'openmo')) throw new Error();
  const { code } = await api<{ code: string }>('/relay/admin/join-codes', 'POST');
  const pairSecret = createRelayPairSecret(crypto);
  const invitation = join(dir, 'invite.txt');
  await save(invitation, buildRelayJoinLink({ app: arg, baseUrl: base, code, ownerPublicKey: publicKey, pairSecret }));
  const input = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const verifyCode = (await input.question('Invite ready in invite.txt. Enter the four digits shown on the joining device: ')).trim();
    if (!/^\d{4}$/.test(verifyCode)) throw new Error();
    const { requests } = await api<{ requests: Pending[] }>('/relay/admin/pair-requests');
    const matches = requests.filter(r => r.verifyCode === verifyCode && !r.replacesExisting &&
      DEVICE_ID_PATTERN.test(r.deviceId) && /^[0-9a-f-]{36}$/.test(r.requestId) &&
      verifyRelayPairProof(crypto, pairSecret, { relayId, deviceId: r.deviceId, publicKey: r.publicKey, proof: r.proof }));
    if (matches.length !== 1) throw new Error();
    const request = matches[0];
    const cert = issueRelayDeviceCert(crypto, seed, {
      relayId, deviceId: request.deviceId, publicKey: request.publicKey, role: 'member', issuedAt: Date.now(),
    });
    await api('/relay/admin/pair-requests/' + request.requestId + '/approve', 'POST', { cert });
    console.log('Approved device ID (retain for revocation):', request.deviceId);
  } finally {
    input.close();
    await unlink(invitation);
  }
}

main().catch(() => {
  console.error('Operation failed. Check owner directory, HTTPS origin, pairing code, expiry and existing enrollment.');
  process.exitCode = 1;
});
