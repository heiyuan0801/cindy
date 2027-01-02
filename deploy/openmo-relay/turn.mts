import { fstatSync, writeFileSync } from 'node:fs';
import { readFile, readlink } from 'node:fs/promises';
import { networkInterfaces } from 'node:os';
import { RelayStore } from '../../packages/device-link-relay/src/store.ts';
import { checkPairedTurn, pairedTurnConfig } from '../../packages/device-link-relay/src/turn.ts';

const socketName = /^\/run\/openmo-[a-z0-9][a-z0-9_-]{0,62}\.sock$/;
const dnsLabel = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i;

function validTurnUrl(value: string): boolean {
  const match = /^turns:([a-zA-Z0-9.-]{1,253}):([1-9][0-9]{0,4})\?transport=tcp$/.exec(value);
  if (!match || Number(match[2]) > 65535) return false;
  const labels = match[1].split('.');
  if (labels.length < 2 || !labels.every(label => dnsLabel.test(label)) || !/^[a-z]/i.test(labels.at(-1)!)) return false;
  try { return new URL('https://' + match[1]).hostname === match[1].toLowerCase(); }
  catch { return false; }
}

export function openMoTurnOptions(env: NodeJS.ProcessEnv, probe = checkPairedTurn) {
  const turnUrl = env.OPENMO_RELAY_TURN_URL;
  if (!turnUrl) return {};
  if (!validTurnUrl(turnUrl)) throw new Error('OPENMO_RELAY_INVALID_TURN_URL');
  const socket = env.OPENMO_RELAY_TURN_SOCKET ?? '/run/openmo-relay-turn.sock';
  if (!socketName.test(socket)) throw new Error('OPENMO_RELAY_INVALID_TURN_SOCKET');
  let pending: Promise<boolean> | undefined;
  return {
    turnUrl,
    turnReady: () => {
      pending ??= Promise.resolve().then(() => probe(socket, 2000))
        .then(() => true, () => false)
        .finally(() => { pending = undefined; });
      return pending;
    },
  };
}

export function openMoTurnSettings(raw: string | undefined) {
  const maxBps = raw === undefined ? 1_500_000 : Number(raw);
  if (!Number.isSafeInteger(maxBps) || maxBps < 1 || maxBps > 4_194_304 ||
    (raw !== undefined && raw !== String(maxBps))) throw new Error('OPENMO_RELAY_INVALID_TURN_BANDWIDTH');
  return { maxBps, runDir: '/run/openmo-relay-turn', realm: 'openmo-relay' as const };
}

export async function writeOpenMoTurnConfig(dataDir: string) {
  const file = fstatSync(3);
  if (!file.isFile() || file.nlink !== 1 || file.size !== 0 || (file.mode & 0o077) !== 0) {
    throw new Error('OPENMO_RELAY_PRIVATE_FILE_REQUIRED');
  }
  const settings = openMoTurnSettings(process.env.OPENMO_RELAY_TURN_MAX_BPS);
  const store = await RelayStore.open(dataDir, () => {});
  writeFileSync(3, pairedTurnConfig(store.mediaSigningKey, settings));
}

export function requireIsolatedTurnNetwork(host: string, current: string, interfaces: string[]) {
  if (!/^net:\[\d+\]$/.test(host) || !/^net:\[\d+\]$/.test(current) || current === host ||
      interfaces.length !== 1 || interfaces[0] !== 'lo') throw new Error('OPENMO_RELAY_PRIVATE_NETWORK_REQUIRED');
}

export async function checkOpenMoTurnNetwork() {
  const host = (await readFile('/run/openmo-relay-turn-ingress/host.netns', 'utf8')).trim();
  requireIsolatedTurnNetwork(host, await readlink('/proc/self/ns/net'), Object.keys(networkInterfaces()));
}
