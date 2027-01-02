import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import test from 'node:test';
import { Submissions } from './submissions.mts';
import { Market } from './store.mts';
import { record } from './intake/content.mts';

const license = readFileSync(new URL('../../LICENSE', import.meta.url), 'utf8').replaceAll('\r\n', '\n');
const skill = { slug: 'community-quality', version: '1.0.0', category: 'office',
  displayName: 'Checklist', license: 'Apache-2.0', description: 'A checklist', instructions: 'Compare two lists.' };

test('recovers only an explicit review decision and keeps the owner after administrator withdrawal', t => {
  const dir = mkdtempSync(join(tmpdir(), 'review-recovery-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'submissions/ledger.json');
  let market = new Market(dir);
  const inbox = new Submissions(dir, market, license);
  const pending = inbox.submit('7', skill, Date.now());
  assert.equal(market.latest().length, 0);
  const data = JSON.parse(readFileSync(file, 'utf8'));
  data[0].status = 'approving';
  writeFileSync(file, JSON.stringify(data));
  const resumed = new Submissions(dir, market, license);
  assert.equal(market.latest()[0]?.version, '1.0.0');
  assert.equal(resumed.mine('7')[0]?.status, 'approved');
  const next = resumed.submit('7', { ...skill, version: '1.0.1', instructions: 'Add a heading.' }, Date.now());
  const display = resumed.review(next.id);
  assert.ok(record(display) && 'zipSha256' in display && typeof display.zipSha256 === 'string');
  resumed.review(next.id, 'approve', { zipSha256: display.zipSha256 });
  assert.equal(resumed.mine('7').find(item => item.id === pending.id)?.status, 'superseded');
  assert.equal(market.history(skill.slug)?.length, 2);
  resumed.withdrawPublic(skill.slug);
  market = new Market(dir);
  const restarted = new Submissions(dir, market, license);
  assert.equal(market.latest().length, 0);
  assert.equal(restarted.mine('7')[0]?.status, 'withdrawn');
  assert.throws(() => restarted.submit('8', { ...skill, version: '1.0.2' }, Date.now()), /VERSION_CONFLICT/);
});

test('ten submissions per hour across withdrawal, deletion and restart', t => {
  const dir = mkdtempSync(join(tmpdir(), 'review-quota-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const market = new Market(dir);
  const inbox = new Submissions(dir, market, license);
  const now = Date.now();
  for (let i = 0; i < 10; i++) {
    const item = inbox.submit('17', { ...skill, version: '1.0.' + i }, now);
    inbox.remove('17', item.id, false);
    inbox.remove('17', item.id, true);
  }
  const restarted = new Submissions(dir, market, license);
  assert.deepEqual(restarted.mine('17'), []);
  assert.throws(() => restarted.submit('17', { ...skill, version: '2.0.0' }, now), /LIMIT_REACHED/);
  assert.equal(restarted.submit('17', { ...skill, version: '2.0.0' }, now + 3600000).status, 'pending_review');
});
