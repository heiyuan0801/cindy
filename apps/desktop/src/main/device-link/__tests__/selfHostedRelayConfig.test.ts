import { beforeEach, expect, it, vi } from 'vitest';

import { acceptOpenMoRelayResult } from '../openmoRelayIdentity';

const build = vi.hoisted(() => ({ IS_OPENMO_DESKTOP: false }));
vi.mock('@cindy/maker-shared/brand-identity', () => build);
const files = vi.hoisted(() => new Map<string, string>());

vi.mock('node:fs', () => ({
  default: {
    readFileSync: (file: string) => {
      const content = files.get(file);
      if (content === undefined) throw Object.assign(new Error('missing'), { code: 'ENOENT' });
      return content;
    },
    writeFileSync: (file: string, content: string) => { files.set(file, content); },
    renameSync: (from: string, to: string) => { files.set(to, files.get(from)!); files.delete(from); },
    mkdirSync: vi.fn(),
    rmSync: (file: string) => { files.delete(file); },
  },
}));
vi.mock('electron', () => ({ safeStorage: {
  isEncryptionAvailable: () => true, encryptString: (s: string) => Buffer.from(s), decryptString: (b: Buffer) => b.toString(),
} }));
vi.mock('../../appSessionState.js', () => ({
  activeOwnerScopeKey: () => 'account-a',
  getActiveAppSession: () => ({ dataOwnerId: 'account-a' }),
  ownerScopedUserDataPath: (...parts: string[]) => parts.join('/'),
}));
vi.mock('../../logger.js', () => ({ createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() }) }));
vi.mock('../../plugin-oauth/identityStore.js', () => ({ oauthSecureStorageAvailable: () => true }));
vi.mock('../selfHostedRelayRouting.js', () => ({ setSelfHostedRelaySource: vi.fn() }));

import { installSelfHostedRelayRouting, invalidateRelayConfigCache, readRelayConfig, writeRelayConfig, writeRelaySecrets, type RelayDeployment } from '../selfHostedRelayConfig';
import { setSelfHostedRelaySource } from '../selfHostedRelayRouting';

const CONFIG = 'device-link-relay/config.json';
const KEY = 'A'.repeat(43);

function deployment(index: number): RelayDeployment {
  return {
    sshHostId: `server-${index}`, address: `203.0.113.${index}`, baseUrl: `https://203.0.113.${index}`,
    relayId: `0000000${index}-0000-4000-8000-000000000000`, name: `Relay ${index}`, ownerPublicKey: KEY,
    relayVersion: '0.3.1', deployedAt: '2026-10-29T00:00:00.000Z', complete: true,
  };
}

const host = { enabled: false, port: 47820, listenAll: false, externalUrl: null, relayId: null };

it('prefers a selected custom relay, blocks a broken selection, and returns to the official route on request', () => {
  build.IS_OPENMO_DESKTOP = true;
  const profile = { id: '123', email: '', name: 'Example', balance: null };
  acceptOpenMoRelayResult({ status: 'connected', profile });
  try {
    const changed = vi.fn();
    const official = { relayId: 'official', baseUrl: 'https://relay.openmo.dev', credential: 'official-only',
      name: 'OpenMo', deviceId: 'desktop', role: 'member' as const, signingSeed: KEY, ownerPublicKey: KEY };
    installSelfHostedRelayRouting(() => official, changed);
    const read = vi.mocked(setSelfHostedRelaySource).mock.calls.at(-1)![0]!;
    expect(read()).toBe(official);
    const active = { ...deployment(2), deviceId: 'desktop', role: 'member' as const, origin: 'join' as const };
    writeRelayConfig({ ...readRelayConfig(), active });
    expect(read()).toBeNull();
    writeRelaySecrets(active.relayId, { credential: 'custom-only', seed: KEY });
    expect(read()).toMatchObject({ baseUrl: active.baseUrl, credential: 'custom-only' });
    writeRelayConfig({ ...readRelayConfig(), active: null });
    expect(read()).toBe(official);
    expect(changed).toHaveBeenCalledTimes(2);
    acceptOpenMoRelayResult({ status: 'signed-out' });
    expect(read()).toBeNull();
  } finally {
    installSelfHostedRelayRouting();
    acceptOpenMoRelayResult({ status: 'signed-out' });
    build.IS_OPENMO_DESKTOP = false;
  }
});

beforeEach(() => {
  files.clear();
  invalidateRelayConfigCache();
});

it('reads a legacy single deployment and writes the list with a legacy copy older versions can read', () => {
  files.set(CONFIG, JSON.stringify({ version: 2, active: null, host, deployment: deployment(1) }));
  expect(readRelayConfig().deployments).toEqual([deployment(1)]);

  const second = deployment(2);
  writeRelayConfig({
    version: 2,
    host,
    active: { relayId: second.relayId, name: second.name, baseUrl: second.baseUrl, role: 'owner', origin: 'server', deviceId: 'device', ownerPublicKey: KEY },
    deployments: [deployment(1), second, { ...deployment(3), sshHostId: 'server-1' }],
  });
  const written = JSON.parse(files.get(CONFIG)!);
  expect(written.deployment).toEqual(second);
  invalidateRelayConfigCache();
  expect(readRelayConfig().deployments).toEqual([deployment(1), second]);
});

it('persists updateIncomplete only on completed deployments', () => {
  const completedWithPendingUpdate: RelayDeployment = { ...deployment(1), updateIncomplete: true };
  const incompleteWithFlag: RelayDeployment = { ...deployment(2), complete: false, updateIncomplete: true };
  writeRelayConfig({
    version: 2,
    host,
    active: null,
    deployments: [completedWithPendingUpdate, incompleteWithFlag],
  });
  invalidateRelayConfigCache();
  expect(readRelayConfig().deployments).toEqual([
    completedWithPendingUpdate,
    { ...deployment(2), complete: false },
  ]);
});

it('keeps different OpenMo accounts in separate relay directories within one local profile', () => {
  build.IS_OPENMO_DESKTOP = true;
  const login = (id: string) => acceptOpenMoRelayResult({
    status: 'connected', profile: { id, email: '', name: 'Example', balance: null },
  });
  try {
    login('123');
    writeRelayConfig({ version: 2, host, active: null, deployments: [deployment(1)] });
    expect(files.has('device-link-relay/openmo/123/config.json')).toBe(true);
    login('456');
    expect(readRelayConfig().deployments).toEqual([]);
    login('123');
    expect(readRelayConfig().deployments).toEqual([deployment(1)]);
    acceptOpenMoRelayResult({ status: 'signed-out' });
    expect(readRelayConfig().deployments).toEqual([]);
    expect(() => writeRelayConfig(readRelayConfig())).toThrow('NOT_SIGNED_IN');
  } finally {
    acceptOpenMoRelayResult({ status: 'signed-out' });
    build.IS_OPENMO_DESKTOP = false;
  }
});
