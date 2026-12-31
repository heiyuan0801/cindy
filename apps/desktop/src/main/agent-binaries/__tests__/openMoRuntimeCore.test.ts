import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { openMoRuntimePin, reuseOpenMoRuntime, type RuntimePin } from '../openMoRuntimeCore.js';
import { pinnedOpenMoEngines } from '../../openmoEngines.js';
import codex from '../../../../../../tools/codex-package/latest.json';

const digest = (data: string) => createHash('sha256').update(data).digest('hex');
const file = (data: string) => [data.length, digest(data), true] as const;
const claude: RuntimePin = { version: '2.0.1', binary: 'claude', files: { claude: file('engine') } };
const pkg: RuntimePin = {
  version: '0.1.2', binary: 'bin/codex',
  files: { 'bin/codex': file('binary'), 'bin/codex-code-mode-host': file('tool'), 'codex-package.json': file('{}') },
};
let dir: string;
let dest: string;
let locations: { home: string; appData: string; searchPath: string };

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'openmo-engine-'));
  dest = path.join(dir, 'OpenMo', 'engines');
  fs.mkdirSync(dest, { recursive: true });
  locations = { home: path.join(dir, 'user'), appData: dir, searchPath: path.join(dir, 'tools') };
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

function write(name: string, data: string) {
  fs.mkdirSync(path.dirname(name), { recursive: true });
  fs.writeFileSync(name, data);
}

it('uses the same release and platform pins as the desktop distributions', () => {
  for (const [platform, asset] of Object.entries(codex.runtimeAssets)) {
    const pin = openMoRuntimePin('codex', platform)!;
    expect(pin.version).toBe(codex.version);
    expect(pin.binary).toBe(asset.entrypoint);
    expect(pin.files[pin.binary][2]).toBe(true);
    expect(pin.files['codex-package.json']).toBeDefined();
    expect(Object.keys(pin.files).every(name => !name.includes('..') && !name.startsWith('/'))).toBe(true);
    const mac = pinnedOpenMoEngines(platform);
    if (mac) {
      expect(pin.version).toBe(mac.codexPackage.version);
      const cc = openMoRuntimePin('claude-code', platform)!;
      expect(cc.version).toBe(mac.claudeCode.version);
      expect(cc.files[cc.binary][1]).toBe(mac.claudeCode.binarySha256);
    }
  }
  expect(openMoRuntimePin('codex', 'unknown')).toBeNull();
});

it('copies only pinned program files into the chosen root without sharing writable files', async () => {
  const source = path.join(dir, 'Cindy/claude-code', claude.version, 'claude');
  write(source, 'engine');
  write(path.join(path.dirname(source), 'settings.json'), 'private');
  const result = await reuseOpenMoRuntime('claude-code', claude, dest, locations);
  const installed = path.join(dest, claude.version, 'claude');
  expect(result).toEqual({ binaryPath: installed, version: claude.version });
  expect(fs.readdirSync(path.dirname(installed)).sort()).toEqual(['.verified', 'claude']);
  expect(fs.lstatSync(installed).isFile()).toBe(true);
  fs.writeFileSync(installed, 'changed');
  expect(fs.readFileSync(source, 'utf8')).toBe('engine');
  expect(await reuseOpenMoRuntime('claude-code', claude, dest, locations)).toBeNull();
  expect(fs.readFileSync(installed, 'utf8')).toBe('changed');
});

it('ignores invalid binaries, checks common CLI paths and never trusts a foreign verified marker', async () => {
  const source = path.join(dir, 'Cindy/claude-code', claude.version);
  write(path.join(source, 'claude'), 'unsafe');
  write(path.join(source, '.verified'), '');
  expect(await reuseOpenMoRuntime('claude-code', claude, dest, locations)).toBeNull();
  expect(fs.readdirSync(dest)).toEqual([]);
  write(path.join(locations.searchPath, 'claude'), 'engine');
  expect(await reuseOpenMoRuntime('claude-code', claude, dest, locations)).toBeTruthy();
});

it('requires the entire Codex distribution and leaves account data and launchers out', async () => {
  const source = path.join(locations.home, '.codex/packages/standalone/current');
  write(path.join(source, 'bin/codex'), 'binary');
  write(path.join(source, 'codex-package.json'), '{}');
  write(path.join(source, 'auth.json'), 'private');
  write(path.join(source, 'codex-path/codex'), 'untrusted');
  expect(await reuseOpenMoRuntime('codex', pkg, dest, locations)).toBeNull();
  write(path.join(source, 'bin/codex-code-mode-host'), 'fake');
  expect(await reuseOpenMoRuntime('codex', pkg, dest, locations)).toBeNull();
  expect(fs.readdirSync(dest)).toEqual([]);
  write(path.join(source, 'bin/codex-code-mode-host'), 'tool');
  expect(await reuseOpenMoRuntime('codex', pkg, dest, locations)).toBeTruthy();
  expect(fs.readdirSync(path.join(dest, pkg.version)).sort()).toEqual(['.verified', 'bin', 'codex-package.json']);
});

it('honors cancellation before publishing any files', async () => {
  write(path.join(locations.searchPath, 'claude'), 'engine');
  await expect(reuseOpenMoRuntime('claude-code', claude, dest, locations, AbortSignal.abort())).rejects.toThrow();
  expect(fs.readdirSync(dest)).toEqual([]);
});
