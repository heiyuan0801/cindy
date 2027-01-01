import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import JSZip from 'jszip';
import { convert, validatePackage } from './convert.mts';
import { jsonBytes, readSource, type Source } from './sources.mts';
import { verifyContents, verifyMarket } from './verify.mts';

function fixture(t: TestContext) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'plugin-intake-fixture-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const dir = path.join(root, 'sample', 'public');
  fs.mkdirSync(dir, { recursive: true });
  const data = {
    LICENSE: Buffer.from('MIT License\nPermission is hereby granted'),
    'ghost.json': jsonBytes({
      schemaVersion: 3, id: 'sample', version: '1.0.0', name: 'Sample',
      minCindyVersion: '0.2.12', entry: 'entry.js', readme: { en: 'guide.md' },
      skill: { items: [{ name: 'sample-skill', dir: 'skills/sample-skill', description: 'A bundled skill' }] },
    }),
    'entry.js': Buffer.from('throw Error("Plugin code must stay inert")'),
    'guide.md': Buffer.from('Guide'),
    'skills/sample-skill/SKILL.md': Buffer.from('---\nname: sample-skill\ndescription: A bundled skill\n---\nTest'),
  };
  const hash = createHash('sha256');
  for (const [file, bytes] of Object.entries(data)) {
    fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    fs.writeFileSync(path.join(dir, file), bytes);
    hash.update(JSON.stringify([file, bytes.length])).update(bytes);
  }
  const source: Source = {
    key: 'sample', repo: 'sample/public', commit: 'a'.repeat(40), dir: '',
    license: 'LICENSE', files: Object.keys(data), sha256: hash.digest('hex'),
  };
  const catalog = new Map([['sample', '1.0.0']]);
  return { dir, root, source, catalog };
}

test('exports only pinned files with attribution and round trips an unsigned package on loopback', async t => {
  const { root, dir, source, catalog } = fixture(t);
  fs.writeFileSync(path.join(dir, 'unlisted.js'), 'unlisted');
  const batch = convert(root, [source], new Set(), catalog);
  const files = batch.get('sample')!;
  assert(!files.has('unlisted.js'));
  assert(files.has('THIRD-PARTY-LICENSES.txt'));
  const zip = new JSZip();
  for (const [name, bytes] of files) zip.file(name, bytes);
  fs.writeFileSync(path.join(root, 'sample-1.0.0.cindy'), await zip.generateAsync({ type: 'nodebuffer' }));
  const result = await verifyMarket(batch, root);
  assert.deepEqual(result.map(r => [r.id, r.skills, r.source.commit]), [['sample', ['sample-skill'], source.commit]]);
  zip.file('entry.js', 'changed');
  await assert.rejects(verifyContents(await zip.generateAsync({ type: 'nodebuffer' }), files), /Changed file/);
});

test('a changed upstream or local path cannot sneak into a locked package', t => {
  const { root, dir, source } = fixture(t);
  assert.throws(() => readSource(root, { ...source, files: ['../outside.js'] }), /Unsafe/);
  assert.throws(() => readSource(root, { ...source, commit: 'main' }), /revision/);
  fs.writeFileSync(path.join(dir, 'entry.js'), 'changed');
  assert.throws(() => readSource(root, source), /content changed/);
});

test('refuses catalog collisions, unlisted versions and mismatched skill declarations', t => {
  const { root, source, catalog } = fixture(t);
  assert.throws(() => convert(root, [source], new Set(['sample']), catalog), /Conflicting/);
  assert.throws(() => convert(root, [source, source], new Set(), catalog), /Conflicting/);
  assert.throws(() => convert(root, [source], new Set(), new Map([['sample', '1.1.0']])), /version mismatch/);
  const files = readSource(root, source);
  files.set('skills/sample-skill/SKILL.md', Buffer.from('---\nname: another\ndescription: Different\n---'));
  assert.throws(() => validatePackage(files), /Invalid bundled skill/);
});

test('rejects a directory link even when it points back to an approved source', t => {
  const { root, dir, source } = fixture(t);
  const alias = path.join(root, 'alias');
  fs.symlinkSync(path.dirname(dir), alias, 'junction');
  assert.throws(() => readSource(root, { ...source, repo: 'alias/public' }), /symlink/);
});
