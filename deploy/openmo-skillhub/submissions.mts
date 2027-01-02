import { randomUUID } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  isCommunitySkill, isCommunitySlug, skillAccount, skillLabel, skillVersion, submissionId, submissionStates,
  type CommunitySkill, type SubmissionSummary,
} from '../../packages/maker-shared/src/openmoSubmission.ts';
import { categories, pack, record, valid } from './intake/content.mts';
import { atomic, Market, MarketError, newer } from './store.mts';

type Row = Omit<SubmissionSummary, 'status'> & {
  status: SubmissionSummary['status'] | 'approving' | 'withdrawing' | 'deleted';
  account: string;
  created: number;
  hash: string;
  draft?: CommunitySkill;
};

function conflict(): never { throw new MarketError(409, 'VERSION_CONFLICT'); }
function denied(): never { throw new MarketError(404, 'NOT_FOUND'); }
function limited(): never { throw new MarketError(429, 'LIMIT_REACHED'); }

function visible(row: Row): SubmissionSummary {
  const { id, slug, displayName, version, reason } = row;
  const status = row.status === 'approving' ? 'pending_review' :
    row.status === 'withdrawing' || row.status === 'deleted' ? 'withdrawn' : row.status;
  return { id, slug, displayName, version, status, ...(reason ? { reason } : {}) };
}

export class Submissions {
  private rows: Row[] = [];
  private readonly file: string;
  constructor(dir: string, private readonly market: Market, private readonly license: string) {
    const root = join(dir, 'submissions');
    mkdirSync(root, { recursive: true, mode: 0o700 });
    const stat = lstatSync(root);
    valid(stat.isDirectory() && !(stat.mode & 0o077));
    this.file = join(root, 'ledger.json');
    if (existsSync(this.file)) {
      const mode = lstatSync(this.file);
      valid(mode.isFile() && !(mode.mode & 0o077) && mode.size <= 32 * 1024 * 1024);
      const rows: unknown = JSON.parse(readFileSync(this.file, 'utf8'));
      valid(Array.isArray(rows) && rows.length <= 10000);
      const ids = new Set<string>();
      const owners = new Map<string, Row>();
      for (const row of rows as Row[]) {
        valid(record(row) && typeof row.id === 'string' && submissionId.test(row.id) && !ids.has(row.id) &&
          typeof row.account === 'string' && skillAccount.test(row.account) && isCommunitySlug(row.slug) &&
          typeof row.version === 'string' && skillVersion.test(row.version) && skillLabel(row.displayName, 80) &&
          Number.isSafeInteger(row.created) && typeof row.hash === 'string' && /^[a-f0-9]{64}$/.test(row.hash) &&
          [...submissionStates, 'deleted', 'approving', 'withdrawing'].includes(row.status) &&
          (row.reason === undefined || (row.status === 'rejected' && skillLabel(row.reason, 180))));
        const previous = owners.get(row.slug);
        valid(!previous || (row.account === previous.account && newer(row.version, previous.version)));
        owners.set(row.slug, row);
        ids.add(row.id);
        if (row.status === 'pending_review' || row.status === 'approving') this.checked(row);
        else valid(!row.draft);
        this.rows.push(row);
      }
    }
    this.finishDecisions();
    for (const row of this.rows) {
      if (row.status === 'approved') valid(this.market.history(row.slug)?.[0]?.zipSha256 === row.hash);
    }
    for (const entry of market.latest()) {
      if (isCommunitySlug(entry.slug)) valid(this.rows.some(row => row.slug === entry.slug && row.status === 'approved'));
    }
  }

  private build(draft: CommunitySkill) {
    valid(isCommunitySkill(draft));
    const { slug, version, license, displayName, description, instructions } = draft;
    const category = [...categories].find(([, id]) => id === draft.category)?.[0];
    const markdown = ['---', 'name: ' + slug, 'description: ' + JSON.stringify(description),
      'license: ' + license, '---', '', instructions, ''].join('\n');
    return pack({ slug, displayName, category, license, version, source: 'Community',
      files: { 'SKILL.md': markdown, 'LICENSE.txt': this.license } }, true);
  }

  private checked(row: Row) {
    const draft = row.draft;
    valid(draft && draft.slug === row.slug && draft.version === row.version && draft.displayName === row.displayName);
    const release = this.build(draft);
    valid(row.hash === release.zipSha256);
    return release;
  }

  private save(next: Row[]) {
    const bytes = Buffer.from(JSON.stringify(next));
    if (bytes.length > 32 * 1024 * 1024) limited();
    atomic(this.file, bytes);
    this.rows = next;
  }

  private finishDecisions() {
    for (const row of this.rows) {
      if (row.status === 'approving') {
        const release = this.checked(row);
        this.market.publish(release.input, row.hash, true);
        this.save(this.rows.map(item => item.id === row.id ? { ...item, status: 'approved', draft: undefined } :
          item.slug === row.slug && item.status === 'approved' ? { ...item, status: 'superseded' } : item));
      } else if (row.status === 'withdrawing') {
        if (this.market.history(row.slug)) {
          valid(this.market.history(row.slug)?.[0]?.zipSha256 === row.hash);
          this.market.withdraw(row.slug);
        }
        this.save(this.rows.map(item => item.id === row.id ? { ...item, status: 'withdrawn' } : item));
      }
    }
  }

  private transition(row: Row, status: Row['status'], reason?: string) {
    this.save(this.rows.map(item => item === row ? { ...item, status, reason,
      displayName: status === 'deleted' ? item.slug : item.displayName,
      draft: status === 'approving' ? item.draft : undefined } : item));
    this.finishDecisions();
    return visible(this.rows.find(item => item.id === row.id)!);
  }

  submit(account: string, draft: unknown, now: number) {
    this.finishDecisions();
    valid(skillAccount.test(account) && isCommunitySkill(draft));
    const { slug, version, displayName } = draft;
    const owned = this.rows.filter(item => item.account === account);
    if (this.rows.length >= 10000 || owned.filter(item => item.created > now - 3600000).length >= 10 ||
      owned.filter(item => item.status === 'pending_review').length >= 5 ||
      this.rows.filter(item => item.status === 'pending_review').length >= 100) limited();
    const previous = this.rows.filter(item => item.slug === slug).at(-1);
    if (previous && (previous.account !== account || previous.status === 'pending_review' ||
      !newer(version, previous.version))) conflict();
    const hash = this.build(draft).zipSha256;
    const row: Row = { id: randomUUID(), slug, version, displayName, account, created: now, draft, hash, status: 'pending_review' };
    this.save([...this.rows, row]);
    return visible(row);
  }

  mine(account: string) {
    this.finishDecisions();
    return this.rows.filter(row => row.account === account && row.status !== 'deleted').reverse().map(visible);
  }

  remove(account: string, id: string, deleting: boolean) {
    this.finishDecisions();
    const row = this.rows.find(r => r.id === id && r.account === account && r.status !== 'deleted');
    if (!row) denied();
    if (deleting && ['rejected', 'withdrawn', 'superseded'].includes(row.status)) return this.transition(row, 'deleted');
    if (!deleting && row.status === 'pending_review') return this.transition(row, 'withdrawn');
    if (!deleting && row.status === 'approved') return this.transition(row, 'withdrawing');
    return conflict();
  }

  withdrawPublic(slug: string) {
    this.finishDecisions();
    const row = this.rows.find(item => item.slug === slug && item.status === 'approved');
    if (!row) denied();
    return this.transition(row, 'withdrawing');
  }

  review(id?: string, action?: 'approve' | 'reject', body?: unknown) {
    this.finishDecisions();
    const pending = this.rows.filter(r => r.status === 'pending_review');
    if (!id) return { items: pending.map(row => ({ ...visible(row), zipSha256: row.hash })) };
    const row = pending.find(item => item.id === id);
    if (!row) denied();
    const release = this.checked(row);
    if (!action) return { ...visible(row), zipSha256: row.hash, skill: release.input };
    valid(record(body));
    if (action === 'reject') {
      valid(skillLabel(body.reason, 180));
      return this.transition(row, 'rejected', body.reason);
    }
    valid(body.zipSha256 === row.hash);
    return this.transition(row, 'approving');
  }
}
