import { createHash } from 'node:crypto';
import { constants, createReadStream, promises as fs } from 'node:fs';
import path from 'node:path';
import claude from '../../../../../tools/claude/latest.json';
import codex from './openmo-runtime-files.json';
import type { ManagedCliKind } from './disabledEnginesCore.js';

type FilePin = readonly [size: number, sha256: string, executable: boolean];
export interface RuntimePin {
  version: string;
  binary: string;
  files: Record<string, FilePin>;
}

export function openMoRuntimePin(kind: ManagedCliKind, platform: string): RuntimePin | null {
  const suffix = platform.startsWith('win32-') ? '.exe' : '';
  if (kind === 'claude-code') {
    const asset = claude.runtimeAssets[platform as keyof typeof claude.runtimeAssets];
    if (!asset?.sha256) return null;
    const binary = 'claude' + suffix;
    return { version: claude.version, binary, files: { [binary]: [asset.size, asset.sha256, true] } };
  }
  const files = codex.platforms[platform as keyof typeof codex.platforms];
  const binary = 'bin/codex' + suffix;
  if (!files || !Object.hasOwn(files, binary)) return null;
  return { version: codex.version, binary, files: files as unknown as RuntimePin['files'] };
}

interface Locations {
  home: string;
  appData: string;
  searchPath: string;
}

function candidates(kind: ManagedCliKind, pin: RuntimePin, { home, appData, searchPath }: Locations) {
  const name = path.basename(pin.binary);
  const cli = kind === 'claude-code';
  const managed = ['Cindy', 'CindyGlobal'].map(name =>
    path.join(appData, name, cli ? 'claude-code' : 'codex-package', pin.version, pin.binary));
  const installed = cli
    ? path.join(home, '.local', 'share', 'claude', 'versions', pin.version)
    : path.join(home, '.codex', 'packages', 'standalone', 'current', pin.binary);
  const dirs = [path.join(home, '.local', 'bin'), ...searchPath.split(path.delimiter)];
  if (process.platform !== 'win32') dirs.push('/opt/homebrew/bin', '/usr/local/bin', '/usr/bin');
  return new Set([...managed, installed, ...dirs.filter(dir => path.isAbsolute(dir) && !dir.startsWith('\\\\'))
    .map(dir => path.join(dir, name))]);
}

async function copyVerified(source: string, destination: string, [size, digest, executable]: FilePin, signal?: AbortSignal) {
  const stat = await fs.lstat(source);
  if (!stat.isFile() || stat.size !== size) return false;
  await fs.mkdir(path.dirname(destination), { recursive: true, mode: 0o700 });
  await fs.copyFile(source, destination, constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE);
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(destination, { signal })) hash.update(chunk);
  if (hash.digest('hex') !== digest) return false;
  await fs.chmod(destination, executable ? 0o755 : 0o644);
  return true;
}

export async function reuseOpenMoRuntime(
  kind: ManagedCliKind, pin: RuntimePin, root: string, locations: Locations, signal?: AbortSignal,
): Promise<{ version: string; binaryPath: string } | null> {
  const target = path.join(root, pin.version);
  if (!(await fs.lstat(root)).isDirectory()) return null;
  try {
    await fs.lstat(target);
    return null;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') return null;
  }
  const visited = new Set<string>();
  for (const candidate of candidates(kind, pin, locations)) {
    signal?.throwIfAborted();
    let staging: string | undefined;
    try {
      const source = await fs.realpath(candidate);
      if (visited.has(source)) continue;
      visited.add(source);
      const stat = await fs.stat(source);
      if (!stat.isFile() || stat.size !== pin.files[pin.binary][0]) continue;
      const packageDir = path.dirname(path.dirname(source));
      if (kind === 'codex' && source !== path.join(packageDir, pin.binary)) continue;
      staging = await fs.mkdtemp(path.join(root, '.openmo-import-'));
      const prepared = path.join(staging, pin.version);
      let complete = true;
      for (const [relative, check] of Object.entries(pin.files)) {
        signal?.throwIfAborted();
        const file = kind === 'claude-code' ? source : path.join(packageDir, relative);
        if ((await fs.realpath(file)) !== file || !await copyVerified(file, path.join(prepared, relative), check, signal)) {
          complete = false;
          break;
        }
      }
      if (!complete) continue;
      await fs.writeFile(path.join(prepared, '.verified'), '', { flag: 'wx' });
      signal?.throwIfAborted();
      await fs.rename(prepared, target);
      return { version: pin.version, binaryPath: path.join(target, pin.binary) };
    } catch {
      signal?.throwIfAborted();
    } finally {
      if (staging) await fs.rm(staging, { force: true, recursive: true });
    }
  }
  return null;
}
