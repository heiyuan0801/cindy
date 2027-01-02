import { isPublicSkillSlug, submissionId } from '../../../packages/maker-shared/src/openmoSubmission.ts';
import { readFileSync } from 'node:fs';
import { valid } from './content.mts';
import { tokenFrom } from '../server.mts';

const token = tokenFrom(process.env.OPENMO_SKILLHUB_PUBLISH_TOKEN_FILE!);
const [command, arg] = process.argv.slice(2);
const base = 'http://127.0.0.1:47832/api/skills-hub/internal/';
const headers = { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' };
if (command === 'publish') {
  const rows = JSON.parse(readFileSync(arg, 'utf8'));
  valid(Array.isArray(rows) && rows.length > 0);
  for (const entry of rows) {
    const response = await fetch(base + 'publish', { method: 'POST', headers, body: JSON.stringify(entry),
      redirect: 'error', signal: AbortSignal.timeout(10000) });
    if (!response.ok) throw new Error('Publish failed: ' + response.status);
    const result = await response.json();
    valid(result.zipSha256 === entry.zipSha256 && result.slug === entry.skill.slug);
    console.info(result.slug, result.version, result.zipSha256);
  }
} else if (command === 'withdraw' && isPublicSkillSlug(arg)) {
  const response = await fetch(base + 'skills/' + arg, { method: 'DELETE', headers,
    redirect: 'error', signal: AbortSignal.timeout(10000) });
  if (!response.ok) throw new Error('Withdraw failed: ' + response.status);
  console.info('withdrawn', arg);
} else {
  const [flag, ...parts] = process.argv.slice(4);
  const list = command === 'list-submissions' && !arg;
  const inspect = command === 'show' && submissionId.test(arg);
  const approve = command === 'approve' && flag === '--sha256' && parts.length === 1 && /^[a-f0-9]{64}$/.test(parts[0]);
  const reject = command === 'reject' && flag === '--reason' && parts.length > 0;
  valid(list || inspect || ((approve || reject) && submissionId.test(arg)));
  const action = approve || reject;
  const suffix = list ? '' : '/' + arg + (action ? '/' + command : '');
  const response = await fetch(base + 'submissions' + suffix, {
    method: action ? 'POST' : 'GET', headers, redirect: 'error', signal: AbortSignal.timeout(10000),
    body: action ? JSON.stringify(approve ? { zipSha256: parts[0] } : { reason: parts.join(' ') }) : undefined,
  });
  if (!response.ok) throw new Error('Review failed: ' + response.status);
  console.info(JSON.stringify(await response.json(), null, 2));
}
