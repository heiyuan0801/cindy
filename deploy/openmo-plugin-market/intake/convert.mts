import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseFrontmatterDocument } from '@cindy/frontmatter';
import {
  authorDeclaredNamespaceReason,
  GHOST_SKILL_MD_MAX_BYTES,
  validateGhostManifest,
  validateStoredGhostManifest,
} from '@cindy/plugin-protocol';
import { checkSkillMdConsistency } from '../../../apps/desktop/src/main/cindy-brain/skillSlot.ts';
import { bundles, type SkillBundle } from './bundles.mts';
import { type Files, type Source, jsonBytes, readSource, requiredFile, writeFiles } from './sources.mts';

export function validatePackage(files: Files) {
  const raw = JSON.parse(requiredFile(files, 'ghost.json').toString());
  const result = validateGhostManifest(raw);
  if (!result.ok) throw new Error(result.reason);
  if (authorDeclaredNamespaceReason(raw) || !validateStoredGhostManifest(raw).ok) {
    throw new Error('Invalid market manifest');
  }
  const manifest = result.manifest;
  for (const name of [
    manifest.entry, manifest.node?.entry, ...(manifest.node?.entries ?? []), manifest.icon,
    manifest.mainView?.html, manifest.settingsHtml, ...Object.values(manifest.readme ?? {}),
    ...Object.values(manifest.locales ?? {}),
  ]) {
    if (name) requiredFile(files, name);
  }
  for (const item of manifest.skill?.items ?? []) {
    const md = requiredFile(files, item.dir + '/SKILL.md');
    if (md.length > GHOST_SKILL_MD_MAX_BYTES || checkSkillMdConsistency(md.toString(), item)) {
      throw new Error('Invalid bundled skill: ' + item.name);
    }
  }
  return manifest;
}

function replaceOnce(files: Files, name: string, from: string, to: string) {
  const body = requiredFile(files, name).toString();
  if (body.split(from).length !== 2) throw new Error('Adaptation needs review: ' + name);
  files.set(name, Buffer.from(body.replace(from, () => to)));
}

function convertSkills(input: Files, bundle: SkillBundle): Files {
  const upstream = JSON.parse(requiredFile(input, '.codex-plugin/plugin.json').toString());
  if (upstream.name !== bundle.source || upstream.license !== 'MIT') throw new Error('Unexpected Codex source');
  const files: Files = new Map();
  const items = bundle.skills.map(name => {
    const dir = 'skills/' + name;
    for (const [key, bytes] of input) {
      if (!key.startsWith(dir + '/')) continue;
      if (key.endsWith('.md')) files.set(key, bytes);
      else if (key === 'skills/systematic-debugging/condition-based-waiting-example.ts') {
        files.set(key + '.md', Buffer.from('~~~ts\n' + bytes.toString() + '\n~~~\n'));
      } else throw new Error('Unreviewed skill resource: ' + key);
    }
    const { data } = parseFrontmatterDocument(requiredFile(files, dir + '/SKILL.md').toString());
    if (data.name !== name || typeof data.description !== 'string') throw new Error('Unexpected skill metadata');
    return { name, dir, description: data.description.trim() };
  });
  if (bundle.source === 'superpowers') {
    const dir = 'skills/systematic-debugging/';
    for (const ref of ['test-driven-development', 'verification-before-completion']) {
      replaceOnce(files, dir + 'SKILL.md', 'superpowers:' + ref, ref);
    }
    replaceOnce(files, dir + 'condition-based-waiting.md', 'condition-based-waiting-example.ts', 'condition-based-waiting-example.ts.md');
    const guide = dir + 'root-cause-tracing.md';
    const section = requiredFile(files, guide).toString().match(/Use the bisection script [\s\S]*?See script for usage\./);
    if (!section) throw new Error('Unexpected debugging guide');
    replaceOnce(files, guide, section[0], 'Run the project’s tests individually in a clean, isolated working directory. Check for the unexpected file after each test and stop at the first test that creates it.');
  }
  const manifest = {
    schemaVersion: 3, id: bundle.id, name: bundle.name, version: upstream.version, minCindyVersion: '0.2.12',
    description: bundle.en, author: upstream.author.name, entry: 'main.js', icon: 'assets/icon.png',
    locales: { en: 'locales/en.json', 'zh-CN': 'locales/zh-CN.json' },
    readme: { en: 'intro/en.md', 'zh-CN': 'intro/zh-CN.md' }, skill: { items },
  };
  const commands = items.map(i => '- /' + i.name).join('\n');
  files.set('main.js', Buffer.from("'use strict';\n"));
  files.set('ghost.json', jsonBytes(manifest));
  files.set('assets/icon.png', requiredFile(input, bundle.icon));
  files.set('locales/en.json', jsonBytes({ name: bundle.name, description: bundle.en }));
  files.set('locales/zh-CN.json', jsonBytes({ name: bundle.title, description: bundle.zh }));
  files.set('intro/en.md', Buffer.from('Try asking “' + bundle.exampleEn + '”\n\nThis adaptation includes these skills from the OpenAI plugin repository. It does not connect an account or run background services.\n\n' + commands + '\n'));
  files.set('intro/zh-CN.md', Buffer.from('试着说「' + bundle.exampleZh + '」\n\n本包选取 OpenAI 插件仓库中的以下技能，无需绑定账号，启用后可在对话中点名使用。\n\n' + commands + '\n'));
  return files;
}

function adaptCommunity(input: Files, source: Source) {
  const files = new Map(input);
  const manifest = JSON.parse(requiredFile(files, 'ghost.json').toString());
  if (manifest.id !== source.key || files.has('cindy-signatures.json')) throw new Error('Unexpected community source');
  if (source.key === 'magpie-usage') {
    replaceOnce(files, 'node/worker.cjs',
      "process.env.CINDY_APP_DIR || path.join(os.homedir(), 'Library', 'Application Support', 'CindyGlobal')",
      "path.join(os.homedir(), 'Library', 'Application Support', 'OpenMo')");
  }
  if (source.key === 'ticktick-connector') {
    delete manifest.icon;
    replaceOnce(files, 'README.md', ' The icon is the official app icon from TickTick’s website.', '');
    replaceOnce(files, 'README.zh-CN.md', '；图标来自 TickTick 官网。', '。');
  }
  if (source.key === 'agy-scout') delete manifest.githubRelease;
  files.set('ghost.json', jsonBytes(manifest));
  return files;
}

export function convert(root: string, sources: Source[], occupied: Set<string>, catalog: Map<string, string>) {
  const outputs = new Map<string, Files>();
  for (const source of sources) {
    const input = readSource(root, source);
    const isSkills = source.repo === 'openai/plugins';
    const packs = isSkills ? bundles.filter(b => b.source === source.key).map(b => convertSkills(input, b))
      : [adaptCommunity(input, source)];
    if (!packs.length) throw new Error('Missing skill selection');
    for (const files of packs) {
      files.set('THIRD-PARTY-LICENSES.txt', requiredFile(input, 'THIRD-PARTY-LICENSES.txt'));
      files.set('OPENMO-SOURCE.json', jsonBytes({
        repo: source.repo, commit: source.commit, directory: source.dir, license: source.license,
        sourceDigest: source.sha256, publisherKind: 'personal', review: 'pending',
      }));
      const manifest = validatePackage(files);
      if (!isSkills && catalog.get(manifest.id) !== manifest.version) throw new Error('Community version mismatch: ' + manifest.id);
      if (occupied.has(manifest.id) || outputs.has(manifest.id)) throw new Error('Conflicting plugin ID: ' + manifest.id);
      outputs.set(manifest.id, files);
    }
  }
  return outputs;
}

export function prepareBatch(inputs: string) {
  const sources: Source[] = JSON.parse(fs.readFileSync(new URL('./lock.json', import.meta.url), 'utf8'));
  type Row = { ghostId: string; version: string; publisherKind: string };
  const catalog = (name: string): Row[] => JSON.parse(fs.readFileSync(path.join(inputs, 'catalog', name + '.json'), 'utf8')).all;
  const occupied = new Set(catalog('openmo').map(p => p.ghostId));
  const community = new Map(catalog('cindy').filter(p => p.publisherKind === 'personal').map(p => [p.ghostId, p.version]));
  return convert(path.join(inputs, 'upstream'), sources, occupied, community);
}

export function convertBatch(inputs: string, output: string) {
  const outputs = prepareBatch(inputs);
  fs.mkdirSync(output);
  const dest = path.join(output, 'community');
  fs.mkdirSync(dest);
  for (const [id, files] of outputs) writeFiles(path.join(dest, id), files);
  return outputs;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [inputs, output] = process.argv.slice(2);
  if (!inputs || !output) throw new Error('Expected input directory and new output directory');
  const outputs = convertBatch(inputs, output);
  process.stdout.write(JSON.stringify([...outputs.keys()]) + '\n');
}
