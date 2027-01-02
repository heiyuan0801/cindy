import { describe, expect, it, vi } from 'vitest';
import { PassThrough } from 'node:stream';
import { EventEmitter, once } from 'node:events';
import path from 'node:path';
import os from 'node:os';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { connect } from 'node:net';
import ssh2 from 'ssh2';
import type { spawn } from 'node:child_process';
import { codespaceKey, codespaceName, codespaceStream, importCodespace, listCodespaces } from '../codespacesTransport';
import { addManagedHostWithInclude, readSshConfig } from '../sshConfig';
import { ConnectionPool, connectionFieldsChanged } from '../ConnectionPool';

const key = path.join(os.homedir(), '.ssh', 'codespaces.auto');
const name = 'demo-cloud-42';
const state = JSON.stringify({ name, state: 'Available' });
const snippet = [
  'Host cs.demo-cloud-42.main', '  User codespace', '  ProxyCommand never-run', '  IdentityFile ' + key,
].join('\n');

it('authenticates both endpoints and runs a request over an SSH jump using loopback fixtures', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'openmo-ssh-'));
  const identityFile = path.join(dir, 'test-key');
  const keys = new Map<string, string>();
  const pool = new ConnectionPool({
    logger: { debug() {}, info() {}, warn() {}, error() {} },
    hostKeys: { async get(id) { return keys.get(id) ?? null; }, async set(id, fp) { keys.set(id, fp); }, reload() {} },
  });
  function port(instance: ssh2.Server) {
    const endpoint = instance.address();
    if (!endpoint || typeof endpoint === 'string') throw new Error('Expected a TCP listener');
    return endpoint.port;
  }
  const server = (jump: boolean) => new ssh2.Server({
    hostKeys: [ssh2.utils.generateKeyPairSync('ecdsa', { bits: 256 }).private],
  }, client => {
    client.on('error', () => client.end());
    client.on('authentication', context => context.method === 'publickey' ? context.accept() : context.reject());
    if (jump) client.on('tcpip', (accept, reject, info) => {
      if (info.destIP !== 'target.test' || info.destPort !== 22) { reject(); return; }
      const socket = connect(port(target), '127.0.0.1');
      socket.once('connect', () => {
        const channel = accept();
        channel.on('close', () => socket.destroy());
        socket.on('error', () => channel.destroy());
        socket.pipe(channel).pipe(socket);
      });
    });
    else client.on('session', accept => accept().on('exec', (open, _reject, request) => {
      const stream = open();
      stream.write(request.command === 'pwd' ? '/workspaces/sample' : 'unknown');
      stream.exit(0);
      stream.end();
    }));
  });
  const target = server(false);
  const gateway = server(true);
  try {
    await writeFile(identityFile, ssh2.utils.generateKeyPairSync('ecdsa', { bits: 256 }).private, { mode: 0o600 });
    for (const instance of [target, gateway]) {
      await new Promise<void>((resolve, reject) => {
        instance.once('error', reject);
        instance.listen(0, '127.0.0.1', resolve);
      });
    }
    const common = { user: 'fixture', identityFile, authMethod: 'key' as const, source: 'manual' as const, managedByCindy: false };
    pool.add({ ...common, id: 'gateway', hostname: '127.0.0.1', port: port(gateway) });
    const worker = pool.add({ ...common, id: 'worker', hostname: 'target.test', port: 22, jumpHost: 'gateway' });
    await pool.connect('gateway');
    await pool.connect('worker');
    expect(keys.size).toBe(2);
    expect((await worker.exec('pwd', { timeoutMs: 3000 })).stdout).toBe('/workspaces/sample');
    await pool.disconnect('gateway');
    await vi.waitFor(() => expect(worker.getStatus()).not.toBe('ready'));
  } finally {
    await pool.dispose();
    gateway.close();
    target.close();
    await rm(dir, { recursive: true, force: true });
  }
}, 15_000);

describe('Codespaces transport', () => {
  it('lists only valid identifiers and drops all other fields', async () => {
    const call = vi.fn().mockResolvedValue(JSON.stringify([
      { name, state: 'Available', repository: 'org/project', other: 'discard' },
      { name: 'other', state: 'Shutdown', repository: { fullName: 'org/other' } },
      { name: 'bad-name;whoami', state: 'Available' },
    ]));
    expect(await listCodespaces(call)).toEqual([
      { name, state: 'Available', repository: 'org/project' },
      { name: 'other', state: 'Shutdown', repository: 'org/other' },
    ]);
    expect(call).toHaveBeenCalledWith(['list', '--limit', '100', '--json', 'name,repository,state']);
  });
  it.each(['--help', 'x;echo', 'u/x', 'x\nx', '', 'a'.repeat(110)])('rejects invalid name %j', async value => {
    const call = vi.fn();
    await expect(importCodespace(value, vi.fn(), call)).rejects.toThrow('Invalid');
    expect(call).not.toHaveBeenCalled();
  });
  it('never starts stopped or different spaces and checks on reconnect', async () => {
    const call = vi.fn().mockResolvedValue(JSON.stringify({ name, state: 'Shutdown' }));
    const launch = vi.fn();
    await expect(importCodespace(name, vi.fn(), call)).rejects.toThrow('Start');
    call.mockResolvedValueOnce(JSON.stringify({ name: 'different', state: 'Available' }));
    await expect(codespaceStream(name, key, new AbortController().signal, vi.fn(), call, launch)).rejects.toThrow('Start');
    expect(call.mock.calls.every(args => args[0][0] === 'view')).toBe(true);
    expect(launch).not.toHaveBeenCalled();
  });
  it('normalizes quoted paths, home directory shortcuts and configured keys', async () => {
    const home = path.join(os.homedir(), 'Test User');
    const filename = path.join(home, '.ssh', 'id_ed25519');
    expect(codespaceKey('"' + filename + '"', home)).toBe(filename);
    expect(codespaceKey('"~/.ssh/id_ed25519"', home)).toBe(filename);
    const call = vi.fn().mockResolvedValueOnce(state).mockResolvedValueOnce(snippet.replace(key, '"~/.ssh/id_rsa"'));
    expect((await importCodespace(name, vi.fn(), call)).identityFile).toBe(path.join(os.homedir(), '.ssh', 'id_rsa'));
  });

  it.each(['~/.ssh/../.ssh/id_rsa', '~/.ssh/config', '~/.ssh/authorized_keys', '~/.ssh/id_rsa.pub',
    '~/.ssh/sub/id_ed25519', '/etc/ssh/id_rsa', 'relative/id_rsa', '~/.ssh/id_rsa;echo'])('refuses unsafe identities %s', file => {
    expect(() => codespaceKey(file)).toThrow();
  });

  it('uses only a validated local key and username from GitHub CLI', async () => {
    const call = vi.fn().mockResolvedValueOnce(state).mockResolvedValueOnce(snippet);
    const config = { ...await importCodespace(name, vi.fn(), call), source: 'ssh-config' as const, managedByCindy: true };
    expect(config.user).toBe('codespace');
    expect(codespaceName(config)).toBe(name);
    const folder = await mkdtemp(path.join(os.tmpdir(), 'space-config-'));
    try {
      const ssh = path.join(folder, 'config');
      const managedConfigPath = path.join(folder, 'hosts');
      await addManagedHostWithInclude(config, ssh, managedConfigPath);
      const hosts = await readSshConfig(ssh, { managedConfigPath });
      expect(codespaceName(hosts[0]!)).toBe(name);
    } finally { await rm(folder, { recursive: true, force: true }); }
    expect(() => codespaceName({ ...config, managedByCindy: false })).toThrow();
    expect(() => codespaceName({ ...config, identityFile: 'other' })).toThrow();
    expect(connectionFieldsChanged(config, { ...config, jumpHost: 'other' })).toBe(true);
    call.mockResolvedValueOnce(state).mockResolvedValueOnce(snippet.replace(key, '/unrelated'));
    await expect(importCodespace(name, vi.fn(), call)).rejects.toThrow('Invalid GitHub CLI SSH identity');
  });
  it('passes binary data in both directions without spawning a shell and stops the subprocess on abort', async () => {
    const controller = new AbortController();
    const child = Object.assign(new EventEmitter(), {
      stdout: new PassThrough(), stdin: new PassThrough(), exitCode: null, killed: false, kill: vi.fn(),
    });
    const launch = vi.fn().mockReturnValue(child);
    const alternate = path.join(os.homedir(), '.ssh', 'id_ed25519');
    const opening = codespaceStream(name, alternate, controller.signal, vi.fn(), async () => state, launch as unknown as typeof spawn);
    child.stdout.write(Buffer.from([83, 83, 72, 255]));
    const socket = await opening;
    expect(launch).toHaveBeenCalledWith('gh', ['codespace', 'ssh', '-c', name, '--stdio', '--', '-i', alternate],
      expect.objectContaining({ shell: false, stdio: ['pipe', 'pipe', 'ignore'] }));
    expect(socket.read()).toEqual(Buffer.from([83, 83, 72, 255]));
    const data = once(child.stdin, 'data');
    socket.write(Buffer.from([2, 3, 4]));
    expect((await data)[0]).toEqual(Buffer.from([2, 3, 4]));
    const closed = once(socket, 'close');
    controller.abort();
    await closed;
    expect(child.kill).toHaveBeenCalledOnce();
  });
});
