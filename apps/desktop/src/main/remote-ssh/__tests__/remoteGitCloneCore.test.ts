import { execFile } from 'node:child_process';
import { mkdtemp, mkdir, realpath, stat, writeFile, readFile, rm, symlink } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { describe, expect, it, vi } from 'vitest';
import type { ExecOpts } from '@cindy/maker-remote-ssh';
import { cloneRemoteProject, remoteCloneRequest } from '../remoteGitCloneCore';

const request = (repo: string, parent = '/srv/data') => remoteCloneRequest({ id: 'test', path: parent, repo });

describe('SSH repository import', () => {
  it.each(['user/project', 'https://github.com/user/project.git', 'git@github.com:user/project', 'ssh://git@github.com/user/project.git'])(
    'normalizes %s without accepting options', repo => {
      const data = request(repo);
      expect(data.resolvedPath).toBe('/srv/data/project');
      expect(data.url).toBe(repo.includes('git@') ? 'git@github.com:user/project.git' : 'https://github.com/user/project.git');
    });
  it.each(['-x/a', 'u/..', 'u/a..b', 'u/.git', 'u/app\n', 'u/p;id', 'u/$(id)', 'u/%2e', 'file:///a', 'ext::foo',
    'https://token@github.com/user/repo', 'https://github.com/owner/repo?access=x', 'ssh://root@github.com/u/p', 'git@other.test:org/p'])(
    'rejects invalid source %j', repo => expect(() => request(repo)).toThrow());
  it.each(['../x', '/srv/../etc', '~/x', '/tmp/a\nb', '/tmp/\0b'])('rejects unsafe parent %j', dir => {
    expect(() => request('u/p', dir)).toThrow();
  });
  it('rejects stale sessions, changed grants and changed host keys', async () => {
    const host = { exec: vi.fn() };
    const check = () => { throw new Error('expired'); };
    await expect(cloneRemoteProject(host, request('u/p'), check)).rejects.toThrow('expired');
    await expect(cloneRemoteProject(host, request('u/p'), vi.fn(), { root: '/srv/another', dev: '1', ino: '2' })).rejects.toThrow();
    expect(host.exec).not.toHaveBeenCalled();
  });
  it('does not return git diagnostics', async () => {
    const host = { exec: vi.fn().mockResolvedValue({ exitCode: 44, stderr: 'sensitive diagnostics' }) };
    await expect(cloneRemoteProject(host, request('u/p'), vi.fn())).rejects.toThrow('Unable to clone the remote project');
  });
});

if (process.platform !== 'win32') {
  it('exercises the server command with a real local Git repository, protecting existing folders and links', async () => {
    const exec = promisify(execFile);
    const dir = await mkdtemp(path.join(await realpath(os.tmpdir()), "project ' $ "));
    const origin = path.join(dir, 'origin');
    const git = (...args: string[]) => exec('git', args, { cwd: origin, env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null' } });
    try {
      await mkdir(origin);
      await git('init', '-q', '-b', 'main');
      await writeFile(path.join(origin, 'readme.md'), 'fixture');
      await git('add', 'readme.md');
      await git('-c', 'user.name=Test', '-c', 'user.email=local@example.invalid', '-c', 'commit.gpgsign=false', 'commit', '-qm', 'fixture');
      const fake = path.join(dir, 'git');
      let failure = 'empty';
      await writeFile(fake, [
        '#!/bin/bash', 'set -eu', 'test "$GIT_TERMINAL_PROMPT" = 0', 'test "$GIT_ALLOW_PROTOCOL" = https:ssh',
        'test "$GIT_SSH_COMMAND" = "ssh -o BatchMode=yes -o StrictHostKeyChecking=yes"',
        'test "$9" = --', 'case "${10}" in https://github.com/u/p.git|https://github.com/u/dirty.git) ;; *) exit 11;; esac',
        'if [ "$FAILURE" = empty ]; then exit 1; fi',
        'if [ "$FAILURE" = dirty ]; then echo keep > partial; exit 1; fi',
        'unset GIT_ALLOW_PROTOCOL', 'export PATH="$BASE_PATH"', 'exec git clone --quiet -- "$SOURCE" .',
      ].join('\n'), { mode: 0o700 });
      const host = {
        async exec(command: string, options?: ExecOpts) {
          options?.beforeDispatch?.();
          const env = { FAILURE: failure, PATH: dir + ':' + process.env.PATH, BASE_PATH: process.env.PATH, SOURCE: origin, HOME: dir };
          try {
            const out = await exec('/bin/sh', ['-c', command], { env });
            return { ...out, signal: null, exitCode: 0 };
          } catch (e) { return { stdout: '', stderr: '', signal: null, exitCode: (e as { code: number }).code }; }
        },
      };
      const clone = () => cloneRemoteProject(host, request('u/p', dir), vi.fn());
      await expect(clone()).rejects.toThrow('Unable to clone');
      await expect(stat(path.join(dir, 'p'))).rejects.toMatchObject({ code: 'ENOENT' });
      failure = '';
      expect((await clone()).resolvedPath).toBe(path.join(dir, 'p'));
      await expect(clone()).rejects.toThrow();
      expect(await readFile(path.join(dir, 'p/readme.md'), 'utf8')).toBe('fixture');
      failure = 'dirty';
      await expect(cloneRemoteProject(host, request('u/dirty', dir), vi.fn())).rejects.toThrow('Unable to clone');
      expect(await readFile(path.join(dir, 'dirty/partial'), 'utf8')).toBe('keep\n');
      await symlink(origin, path.join(dir, 'link'));
      await expect(cloneRemoteProject(host, request('u/link', dir), vi.fn())).rejects.toThrow();
      expect(await readFile(path.join(origin, 'readme.md'), 'utf8')).toBe('fixture');
    } finally { await rm(dir, { force: true, recursive: true }); }
  });
}
