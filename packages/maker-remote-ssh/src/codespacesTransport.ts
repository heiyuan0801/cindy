import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { Duplex, Readable, Writable } from 'node:stream';
import os from 'node:os';
import path from 'node:path';
import type { HostConfig } from './types.js';

const exec = promisify(execFile);
const suffix = '.codespaces.openmo.invalid';
export function codespaceKey(raw: string, home = os.homedir()): string {
  const dir = path.join(home, '.ssh');
  const unquoted = raw.trim().replace(/^"([^"]+)"$/, '$1');
  const filename = unquoted.replace(/^~[/\\]/, () => home + path.sep);
  if (/[\p{C}"\x60]/u.test(filename) || filename.split(/[/\\]/).some(part => part === '..' || part === '.') ||
      !path.isAbsolute(filename) || path.relative(dir, path.dirname(filename)) !== '' ||
      !/^(?:codespaces(?:\.auto)?|id_(?:ed25519|ecdsa|rsa)(?:_sk)?)$/.test(path.basename(filename)))
    throw new Error('Invalid GitHub CLI SSH identity');
  return path.normalize(filename);
}
const valid = (name: unknown): name is string => typeof name === 'string' && /^[a-z0-9][a-z0-9-]{0,99}$/.test(name);
const options = () => ({
  shell: false as const, windowsHide: true, cwd: os.homedir(),
  env: { ...process.env, GH_PROMPT_DISABLED: '1', GH_HOST: 'github.com', GH_DEBUG: '', GH_NO_UPDATE_NOTIFIER: '1' },
});
type Run = (args: string[], signal?: AbortSignal) => Promise<string>;
const run: Run = async (args, signal) => {
  try {
    return (await exec('gh', ['codespace', ...args], { ...options(), signal, timeout: 20_000, maxBuffer: 1024 * 1024 })).stdout;
  } catch {
    throw new Error('GitHub CLI unavailable. Check gh auth status and Codespaces access.');
  }
};

export interface Codespace { name: string; repository: string; state: string }

export async function listCodespaces(call: Run = run): Promise<Codespace[]> {
  const raw = await call(['list', '--limit', '100', '--json', 'name,repository,state']);
  try {
    const list: unknown = JSON.parse(raw);
    if (!Array.isArray(list)) throw new Error();
    return list.flatMap(row => {
      if (!valid(row?.name) || typeof row.state !== 'string' || !/^[a-zA-Z]{1,40}$/.test(row.state)) return [];
      const repo = typeof row.repository === 'string' ? row.repository : row.repository?.fullName;
      return [{ name: row.name, state: row.state, repository: typeof repo === 'string' && /^[\w.-]+\/[\w.-]+$/.test(repo) ? repo : '' }];
    });
  } catch { throw new Error('Invalid Codespaces listing'); }
}

async function requireRunning(name: string, call: Run, signal?: AbortSignal) {
  if (!valid(name)) throw new Error('Invalid Codespace name');
  const raw = await call(['view', '-c', name, '--json', 'name,state'], signal);
  try {
    const space = JSON.parse(raw);
    if (space.name === name && space.state === 'Available') return;
  } catch {}
  throw new Error('Start this Codespace on GitHub before connecting');
}

export async function importCodespace(name: string, check: () => void, call: Run = run) {
  check();
  await requireRunning(name, call);
  check();
  const config = await call(['ssh', '-c', name, '--config']);
  check();
  const users = [...config.matchAll(/^[ \t]*User[ \t]+([a-z_][a-z0-9_.-]{0,63})[ \t]*\r?$/gim)];
  const keys = [...config.matchAll(/^[ \t]*IdentityFile[ \t]+([^\r\n]+)\r?$/gim)];
  if (users.length !== 1 || keys.length !== 1 ||
      !config.split(/\r?\n/).some(line => line.startsWith('Host cs.' + name + '.')))
    throw new Error('Check the SSH server and GitHub CLI version');
  return { id: 'cs-' + name, displayName: 'Codespaces · ' + name, hostname: name + suffix,
    port: 22, user: users[0]![1]!, authMethod: 'key' as const, identityFile: codespaceKey(keys[0]![1]!) };
}

export function codespaceName(config: HostConfig): string | undefined {
  if (!config.hostname.endsWith(suffix)) return;
  const name = config.hostname.slice(0, -suffix.length);
  if (!valid(name) || config.id !== 'cs-' + name || !config.managedByCindy || config.port !== 22 ||
      config.authMethod !== 'key' || !config.identityFile || codespaceKey(config.identityFile) !== config.identityFile ||
      config.sshAuthentication?.unsupportedReason ||
      config.jumpHost || config.hostKeyAlias) throw new Error('Invalid Codespaces connection settings');
  return name;
}

export async function codespaceStream(name: string, identityFile: string, signal: AbortSignal, check: () => void,
  call: Run = run, launch = spawn): Promise<Duplex> {
  check();
  const key = codespaceKey(identityFile);
  await requireRunning(name, call, signal);
  check();
  signal.throwIfAborted();
  const child = launch('gh', ['codespace', 'ssh', '-c', name, '--stdio', '--', '-i', key], {
    ...options(), stdio: ['pipe', 'pipe', 'ignore'],
  });
  const socket = Duplex.fromWeb({ readable: Readable.toWeb(child.stdout), writable: Writable.toWeb(child.stdin) });
  const close = () => {
    if (child.exitCode === null && !child.killed) child.kill();
  };
  const failed = () => socket.destroy(new Error('Codespaces SSH connection closed'));
  const cancel = () => socket.destroy();
  signal.addEventListener('abort', cancel, { once: true });
  socket.once('close', () => { signal.removeEventListener('abort', cancel); close(); });
  socket.on('error', close);
  child.once('error', failed);
  child.once('exit', () => socket.destroy());
  await new Promise<void>((resolve, reject) => {
    const fail = () => { clearTimeout(timer); cancel(); reject(new Error('Codespaces SSH server unavailable')); };
    const timer = setTimeout(fail, 45_000);
    socket.once('close', fail);
    socket.once('readable', () => {
      if (!socket.readableLength) { fail(); return; }
      clearTimeout(timer);
      socket.removeListener('close', fail);
      resolve();
    });
    if (signal.aborted) fail();
  });
  return socket;
}
