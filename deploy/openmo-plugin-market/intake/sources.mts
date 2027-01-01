import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export interface Source {
  key: string;
  repo: string;
  commit: string;
  dir: string;
  files: string[];
  license: string;
  sha256: string;
}

export type Files = Map<string, Buffer>;

export function safePath(name: string): string[] {
  const parts = name.split('/');
  if (!parts.every(p => /^[A-Za-z0-9_-][A-Za-z0-9_.-]*$/.test(p) || p === '.codex-plugin')) {
    throw new Error('Unsafe source path');
  }
  return parts;
}

function readRegularFile(root: string, name: string) {
  let file = root;
  for (const part of safePath(name)) {
    file = path.join(file, part);
    const stat = fs.lstatSync(file, { bigint: true });
    if (stat.isSymbolicLink()) throw new Error('Source symlink rejected');
  }
  const stat = fs.lstatSync(file, { bigint: true });
  if (!stat.isFile() || stat.size > 2_097_152n) throw new Error('Unsupported source file');
  return fs.readFileSync(file);
}

export function readSource(root: string, source: Source): Files {
  if (!/^[a-f0-9]{40}$/.test(source.commit) || !/^[\w.-]+\/[\w.-]+$/.test(source.repo)) {
    throw new Error('Source revision missing');
  }
  const files: Files = new Map();
  const hash = createHash('sha256');
  const prefix = source.dir ? source.dir + '/' : '';
  for (const name of source.files) {
    const bytes = readRegularFile(root, source.repo + '/' + name);
    hash.update(JSON.stringify([name, bytes.length])).update(bytes);
    const relative = name === source.license ? 'THIRD-PARTY-LICENSES.txt' :
      name.startsWith(prefix) ? name.slice(prefix.length) : name;
    if (files.has(relative)) throw new Error('Duplicate file in source');
    files.set(relative, bytes);
  }
  if (hash.digest('hex') !== source.sha256) throw new Error('Source content changed: ' + source.key);
  const license = requiredFile(files, 'THIRD-PARTY-LICENSES.txt').toString();
  if (!license.includes('MIT License') || !license.includes('Permission is hereby granted')) {
    throw new Error('Review the source license');
  }
  return files;
}

export function requiredFile(files: Files, name: string): Buffer {
  const file = files.get(name);
  if (!file?.length) throw new Error('Missing file: ' + name);
  return file;
}

export function jsonBytes(data: unknown): Buffer {
  return Buffer.from(JSON.stringify(data, null, 2) + '\n');
}

export function writeFiles(root: string, files: Files) {
  fs.mkdirSync(root);
  for (const [name, bytes] of files) {
    const filename = path.join(root, ...safePath(name));
    fs.mkdirSync(path.dirname(filename), { recursive: true });
    fs.writeFileSync(filename, bytes, { flag: 'wx' });
  }
}
