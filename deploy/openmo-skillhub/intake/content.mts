import { isCommunitySlug, sensitiveSkillText, skillVersion } from '../../../packages/maker-shared/src/openmoSubmission.ts';
import { createHash } from 'node:crypto';
import { zipSync } from 'fflate';
import { parse } from 'yaml';

export type Source = {
  slug: string;
  displayName: string;
  category: string;
  version: string;
  source: 'OpenMo' | 'Community';
  license: 'Apache-2.0';
  files: Record<string, string>;
};

export const categories = new Map([['办公', 'office'], ['开发', 'development'], ['数据', 'data']]);
export const sha = (bytes: string | Uint8Array) => createHash('sha256').update(bytes).digest('hex');
export const slugOk = (value: unknown): value is string => typeof value === 'string' &&
  /^openmo-[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value) && value.length <= 64;
export const versionOk = (value: unknown): value is string => typeof value === 'string' &&
  skillVersion.test(value);
export const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value) && Object.getPrototypeOf(value) === Object.prototype;

export function valid(ok: unknown): asserts ok {
  if (!ok) throw new Error('INVALID_SKILL');
}

export function pack(value: unknown, community = false) {
  valid(record(value) && Object.keys(value).sort().join(',') === 'category,displayName,files,license,slug,source,version');
  const { slug, version, displayName, category, source, license, files } = value;
  valid(typeof slug === 'string' && (community ? isCommunitySlug(slug) : slugOk(slug)) && versionOk(version) && typeof displayName === 'string' &&
    displayName === displayName.trim() && /^[^\p{C}<>]{1,80}$/u.test(displayName));
  valid(!sensitiveSkillText(displayName) && typeof source === 'string' && source === (community ? 'Community' : 'OpenMo') && license === 'Apache-2.0' && typeof category === 'string' && categories.has(category));
  valid(record(files) && Object.keys(files).length <= 34 && typeof files['SKILL.md'] === 'string'
    && typeof files['LICENSE.txt'] === 'string' && files['LICENSE.txt'].includes('Apache License')
    && files['LICENSE.txt'].includes('Version 2.0, January 2004'));
  const archive: Record<string, Uint8Array> = {};
  let total = 0;
  const entries = Object.keys(files).sort().map(path => {
    valid(/^(?:SKILL\.md|LICENSE\.txt|references\/[a-z0-9][a-z0-9-]{0,79}\.md)$/.test(path)
      && !/^references\/(?:con|prn|aux|nul|com[1-9]|lpt[1-9])\./.test(path));
    const content = files[path];
    valid(typeof content === 'string' && content.trim() && !content.includes('\0') &&
      !sensitiveSkillText(content));
    const bytes = Buffer.from(content);
    total += bytes.length;
    valid(bytes.length <= 65536 && total <= 262144 && bytes.toString() === content);
    archive[path] = bytes;
    return { path, size: bytes.length, sha256: sha(bytes), truncated: false,
      language: path.endsWith('.md') ? 'markdown' : 'plaintext' };
  });
  const fm = /^---\n([\s\S]{1,4096}?)\n---\n([\s\S]+)$/.exec(files['SKILL.md']);
  valid(fm && fm[2].trim());
  const parsed = parse(fm[1], { maxAliasCount: 0, schema: 'failsafe' });
  valid(record(parsed) && Object.keys(parsed).sort().join(',') === 'description,license,name'
    && parsed.name === slug && parsed.license === license && typeof parsed.description === 'string'
    && parsed.description.trim() && parsed.description.length <= 512);
  const zip = Buffer.from(zipSync(archive, { level: 0, mtime: new Date(2000, 0, 1) }));
  const folderHash = sha(entries.map(e => e.path + ':' + e.sha256).sort().join('\n'));
  return {
    input: value as Source, entries, zip, zipSha256: sha(zip),
    info: { slug, version, displayName, summary: parsed.description, description: parsed.description, folderHash,
      fileHash: folderHash, visibility: 'public', isMine: false, canManage: false, isCreator: false,
      owner: { slug: community ? 'community' : 'openmo', name: source, type: 'personal' }, publisher: { name: source },
      license, categories: [{ slug: categories.get(category)!, name: category, source: 'platform' }] },
  };
}
