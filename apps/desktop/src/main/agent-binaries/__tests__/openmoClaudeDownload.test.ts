import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { createBinaryProvisioner } from '../factory.js';

const state = vi.hoisted(() => ({ root: '', download: vi.fn() }));
const platform = `${process.platform}-${process.arch}`;
const body = Buffer.from('fixture-binary');
const sha256 = createHash('sha256').update(body).digest('hex');
const asset = {
  version: '1.2.3', file: `claude-code-releases/1.2.3/${platform}/claude`,
  size: body.length, sha256, binarySha256: sha256,
};
const manifest = { app: { version: '1.0.0' }, claudeCode: asset };
vi.mock('@cindy/maker-shared/brand-identity', () => ({ IS_OPENMO_DESKTOP: true }));
vi.mock('../../openmoEngines.js', () => ({ pinnedOpenMoEngines: () => manifest }));
vi.mock('../managed-root.js', () => ({ engineRoot: () => state.root }));
vi.mock('../../manifestService.js', () => ({
  getBaseUrl: () => 'https://relay.openmo.dev/cdn',
  getPlatformKey: () => platform,
  getCachedManifest: () => manifest,
}));
vi.mock('../../downloader/index.js', () => ({
  createDownloader: () => state.download, download: state.download, DownloadError: class extends Error {},
}));

afterEach(() => {
  state.download.mockReset();
  fs.rmSync(state.root, { recursive: true, force: true });
});

function setup() {
  state.root = fs.mkdtempSync(path.join(os.tmpdir(), 'openmo-claude-'));
  state.download.mockImplementation(async ({ targetPath }) => {
    fs.writeFileSync(targetPath, body);
  });
  return createBinaryProvisioner({
    vendorKey: 'claude', manifestField: 'claudeCode', installSubdir: 'claude-code',
    artifact: { kind: 'gz', binaryName: 'claude' },
  });
}

it.each([false, true])('keeps the pinned Claude binary intact and checks the installed file, prefetch=%s', async prefetch => {
  const service = setup();
  if (prefetch) expect(await service.prefetch({ manifest })).toBe(true);
  const verifyBinary = vi.fn(async (file: string) => fs.readFileSync(file).equals(body));
  const result = await service.prepare({ manifest, verifyBinary, allowDownload: !prefetch });
  expect(result.ready).toBe(true);
  expect(verifyBinary).toHaveBeenCalledOnce();
  expect(state.download).toHaveBeenCalledOnce();
  expect(state.download).toHaveBeenCalledWith(expect.objectContaining({
    url: 'https://downloads.claude.ai/' + asset.file, sha256, expectedSize: body.length,
  }));
  expect(fs.readFileSync(result.binaryPath)).toEqual(body);
});

it('refuses an unpinned file before downloading or marking a runtime as usable', async () => {
  const service = setup();
  const tampered = { ...manifest, claudeCode: { ...asset, size: asset.size + 1 } };
  expect(await service.prefetch({ manifest: tampered })).toBe(false);
  expect((await service.prepare({ manifest: tampered })).ready).toBe(false);
  expect(state.download).not.toHaveBeenCalled();
});
