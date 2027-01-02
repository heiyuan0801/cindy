import { posix } from 'node:path';
import type { RemoteHost } from '@cindy/maker-remote-ssh';
import { requireObject, requireString, throwIpcError } from '../utils/ipcValidate.js';
import { shellQuoteSh } from './remoteSshAgentTransportCore.js';
import type { SshPhysicalDirectory } from './sshConnectedPathCore.js';

const invalid = () => throwIpcError('INVALID_PARAMS', 'Invalid remote project');
const slug = /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,99}$/;

export function remoteCloneRequest(raw: unknown) {
  const args = requireObject(raw);
  const id = requireString(args.id, 'id');
  const repo = requireString(args.repo, 'repo');
  const parent = requireString(args.path, 'path');
  if (!id.trim() || id.length > 512 || !parent.startsWith('/') || parent.length > 3900 ||
      posix.normalize(parent) !== parent || /[\p{C}\p{Zl}\p{Zp}]/u.test(parent) ||
      repo.length > 512 || /[\s\\\p{C}]/u.test(repo)) return invalid();
  const match = /^(?:(https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/))?([^/]+)\/([^/]+)\/?$/i.exec(repo);
  if (!match) return invalid();
  const [, prefix, owner, rawName] = match;
  const name = rawName.replace(/\.git$/i, '');
  if (!/^[a-zA-Z0-9][a-zA-Z0-9-]{0,38}$/.test(owner) || !slug.test(name) || name.endsWith('.') || name.includes('..')) return invalid();
  const url = (prefix && !prefix.toLowerCase().startsWith('https:') ? 'git@github.com:' : 'https://github.com/') + owner + '/' + name + '.git';
  return { id, parent, name, url, resolvedPath: posix.join(parent, name) };
}

const script = [
  'set -eu',
  'cd -P -- "$1" 2>/dev/null || exit 41',
  '[ "$PWD" = "$1" ] || exit 41',
  'if [ -n "$4" ]; then',
  '  python3 -c \'import os,sys; s=os.stat("."); sys.exit(0 if (str(s.st_dev),str(s.st_ino))==tuple(sys.argv[1:]) else 1)\' "$4" "$5" || exit 41',
  'fi',
  'command -v git >/dev/null || exit 42',
  'if ! mkdir -- "$2" 2>/dev/null; then',
  '  if [ -e "$2" ] || [ -L "$2" ]; then exit 43; fi',
  '  exit 41',
  'fi',
  'cd -P -- "$2" || exit 41',
  '[ "$PWD" = "$6" ] || exit 41',
  'export GIT_TERMINAL_PROMPT=0 GCM_INTERACTIVE=never GIT_ALLOW_PROTOCOL=https:ssh',
  'export GIT_SSH_COMMAND="ssh -o BatchMode=yes -o StrictHostKeyChecking=yes"',
  'if ! git -c core.hooksPath=/dev/null -c http.followRedirects=false -c submodule.recurse=false clone --quiet -- "$3" . </dev/null >/dev/null 2>&1; then',
  '  if [ . -ef "$6" ]; then rmdir -- "$6" 2>/dev/null || true; fi',
  '  exit 44',
  'fi',
].join('\n');

export async function cloneRemoteProject(
  host: Pick<RemoteHost, 'exec'>, request: ReturnType<typeof remoteCloneRequest>, check: () => void,
  grant?: SshPhysicalDirectory, signal?: AbortSignal,
) {
  const { parent, name, url, resolvedPath } = request;
  if (grant && (grant.root !== parent || !/^\d+$/.test(grant.dev) || !/^[1-9]\d*$/.test(grant.ino)))
    throwIpcError('PERMISSION_DENIED', 'Select the remote parent directory again');
  const command = 'bash -c ' + [script, '_', parent, name, url, grant?.dev ?? '', grant?.ino ?? '', resolvedPath].map(shellQuoteSh).join(' ');
  check();
  const result = await host.exec(command, {
    timeoutMs: 300_000, maxOutputBytes: 4096, label: 'remote-project-clone', beforeDispatch: check, signal,
  });
  check();
  if (result.exitCode === 43) throwIpcError('ALREADY_EXISTS', 'The project directory already exists');
  if (result.exitCode === 42) throwIpcError('NOT_FOUND', 'Git is unavailable on the remote host');
  if (result.exitCode !== 0) throwIpcError('SSH_EXEC_FAILED', 'Unable to clone the remote project');
  return { resolvedPath };
}
