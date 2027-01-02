import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pack, sha, valid, type Source } from './intake/content.mts';

type Row = { skill: Source; zipSha256: string; updatedAt: string };
type Release = ReturnType<typeof pack> & { updatedAt: string };

export class MarketError extends Error {
  constructor(readonly status: number, readonly code: string) { super(code); }
}

export function atomic(file: string, data: Buffer | string) {
  const temp = file + '.' + randomUUID();
  writeFileSync(temp, data, { flag: 'wx', mode: 0o600, flush: true });
  renameSync(temp, file);
}

export function newer(version: string, previous: string) {
  const a = version.split('.').map(Number);
  const b = previous.split('.').map(Number);
  const index = a.findIndex((n, i) => n !== b[i]);
  return index >= 0 && a[index] > b[index];
}

export class Market {
  private readonly index: string;
  private readonly objects: string;
  private versions = new Map<string, Release[]>();
  private archives = new Map<string, Buffer>();
  updatedAt: string;

  constructor(dir: string) {
    this.index = join(dir, 'index.json');
    this.objects = join(dir, 'objects');
    mkdirSync(this.objects, { recursive: true, mode: 0o700 });
    const data = existsSync(this.index) ? JSON.parse(readFileSync(this.index, 'utf8')) :
      { releases: [], updatedAt: new Date().toISOString() };
    valid(Array.isArray(data.releases) && typeof data.updatedAt === 'string');
    this.updatedAt = data.updatedAt;
    for (const row of data.releases as Row[]) {
      const release = pack(row.skill, row.skill.source === 'Community');
      valid(release.zipSha256 === row.zipSha256 && typeof row.updatedAt === 'string');
      const zip = readFileSync(join(this.objects, row.zipSha256 + '.zip'));
      valid(sha(zip) === row.zipSha256);
      const name = row.skill.slug;
      const history = this.versions.get(name) ?? [];
      valid(!history.length || newer(history.at(-1)!.input.version, row.skill.version));
      this.versions.set(name, [...history, { ...release, updatedAt: row.updatedAt }]);
      this.archives.set(row.zipSha256, zip);
    }
  }

  private save(versions: Map<string, Release[]>, updatedAt: string) {
    const releases: Row[] = [];
    const archives = new Map<string, Buffer>();
    for (const entries of versions.values()) {
      for (const item of entries) {
        releases.push({ skill: item.input, zipSha256: item.zipSha256, updatedAt: item.updatedAt });
        archives.set(item.zipSha256, item.zip);
      }
    }
    atomic(this.index, JSON.stringify({ releases, updatedAt }));
    this.versions = versions;
    this.archives = archives;
    this.updatedAt = updatedAt;
  }

  publish(input: unknown, expected: unknown, community = false) {
    const release = pack(input, community);
    valid(expected === release.zipSha256);
    const { slug, version } = release.input;
    const history = this.versions.get(slug) ?? [];
    const current = history[0];
    if (current && !newer(version, current.input.version)) {
      if (current.input.version === version && current.zipSha256 === release.zipSha256 &&
        current.input.displayName === release.input.displayName && current.input.category === release.input.category) {
        return { slug, version, zipSha256: release.zipSha256 };
      }
      throw new MarketError(409, 'VERSION_CONFLICT');
    }
    const updatedAt = new Date().toISOString();
    const file = join(this.objects, release.zipSha256 + '.zip');
    if (existsSync(file)) valid(sha(readFileSync(file)) === release.zipSha256);
    else atomic(file, release.zip);
    this.save(new Map(this.versions).set(slug, [{ ...release, updatedAt }, ...history]), updatedAt);
    return { slug, version, zipSha256: release.zipSha256 };
  }

  withdraw(slug: string) {
    const versions = new Map(this.versions);
    if (!versions.delete(slug)) throw new MarketError(404, 'NOT_FOUND');
    this.save(versions, new Date().toISOString());
  }

  latest() {
    return [...this.versions.values()].map(([entry]) => ({
      ...entry.info, updatedAt: entry.updatedAt, marketVersion: entry.info.version,
    }));
  }

  archive(hash: string) { return this.archives.get(hash); }
  history(slug: string) { return this.versions.get(slug); }
}
