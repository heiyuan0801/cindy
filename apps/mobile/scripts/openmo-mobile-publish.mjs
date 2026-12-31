import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, readFileSync, readdirSync } from 'node:fs';
import { releasePlan, tagPrefix } from './lib/openmo-mobile-release.mjs';

const { GITHUB_REPOSITORY: repo, GITHUB_SHA: sha, VERSION: version, PLATFORM: platform,
  SIGNING: signing, DRAFT: draft, GITHUB_EVENT_NAME: event } = process.env;
const push = event === 'push';
const tag = tagPrefix + version;
const gh = (...args) => execFileSync('gh', args, { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
const api = (route, ...flags) => JSON.parse(gh('api', 'repos/' + repo + '/' + route, ...flags));
const suffix = platform === 'ios' ? '.ipa' : '.apk';
const binary = 'OpenMo-' + version + '-' + platform + '-' + signing + suffix;
const sums = 'SHA256SUMS-' + platform + '.txt';
const digests = {};
const entries = readdirSync('.', { withFileTypes: true });
if (entries.length !== 2 || entries.some(item => !item.isFile() || ![binary, sums].includes(item.name))) {
  throw new Error('Unexpected release artifact set');
}
for (const name of [binary, sums]) {
  const hash = createHash('sha256');
  for await (const part of createReadStream(name)) hash.update(part);
  digests[name] = hash.digest('hex');
}
if (readFileSync(sums, 'utf8').trim() !== digests[binary] + '  ' + binary) throw new Error('Checksum failed');
const refs = api('git/matching-refs/tags/' + tag);
const ref = refs.find(item => item.ref === 'refs/tags/' + tag);
const hasTag = Boolean(ref);
const target = ref?.object.type === 'tag' ? api('git/tags/' + ref.object.sha).object : ref?.object;
if (hasTag && target?.type !== 'commit') throw new Error('Expected a mobile tag pointing at a commit');
const tagSha = target?.sha;
const releases = api('releases?per_page=100', '--paginate', '--slurp').flat().filter(item => item.tag_name === tag);
if (releases.length > 1) throw new Error('Ambiguous release tag');
const release = releases[0];
const { files, publish } = releasePlan({ version, platform, signing, draft, sha, tagSha, push, release, digests });
if (!release) {
  gh('release', 'create', tag, ...files, '--repo', repo, '--target', sha, '--latest=false',
    '--title', 'OpenMo Mobile ' + version, '--notes', 'OpenMo ' + version + ' · ' + sha.slice(0, 12),
    ...(publish ? [] : ['--draft']), ...(hasTag ? ['--verify-tag'] : []));
} else {
  if (files.length) gh('release', 'upload', tag, ...files, '--repo', repo, ...(release.draft ? ['--clobber'] : []));
  if (publish && release.draft) gh('release', 'edit', tag, '--repo', repo, '--draft=false', '--latest=false');
}
