import { describe, expect, it, vi } from 'vitest';
import type { RemoteHost } from '@cindy/maker-remote-ssh';
import { readConnectedWorkspace } from '../connectedCloudWorkspaces';

function setup() {
  const current = vi.fn();
  const assertCurrent = vi.fn();
  const exec = vi.fn(async (_cmd: string, opts: { beforeDispatch: () => void }) => {
    opts.beforeDispatch();
    return { exitCode: 0, stdout: 'OK /workspaces\nD hello world\nL src\nD ../invalid\nD ..\n' };
  });
  const host = { getStatus: () => 'ready', captureReadyHostKey: async () => ({ assertCurrent }), exec };
  const config = { id: 'dev', hostname: 'repo.codespaces.openmo.invalid', displayName: 'Work', identityFile: '/private' };
  const list = () => [
    { status: 'ready', config },
    { status: 'ready', config: { ...config, id: 'peer', deviceHost: true } },
    { status: 'connecting', config: { ...config, id: 'other' } },
  ] as unknown as ReturnType<Parameters<typeof readConnectedWorkspace>[0]['list']>;
  const get = vi.fn(() => host as unknown as RemoteHost);
  return { pool: { list, get }, current, assertCurrent, exec };
}

describe('paired cloud workspace reads', () => {
  const dir = { action: 'directory', hostId: 'dev', path: '/workspaces' } as const;

  it('only projects connected servers, without device aliases or private connection settings', async () => {
    const { pool, current } = setup();
    expect(await readConnectedWorkspace(pool, { action: 'hosts' }, current)).toEqual({
      kind: 'hosts', hosts: [{ id: 'dev', name: 'Work', kind: 'codespaces' }],
    });
    for (const hostId of ['peer', 'other', 'missing']) {
      await expect(readConnectedWorkspace(pool, { ...dir, hostId }, current)).rejects.toThrow('SSH_NOT_CONNECTED');
    }
    expect(pool.get).not.toHaveBeenCalled();
  });

  it('returns the resolved folder and names after checking the live host', async () => {
    const { pool, current, assertCurrent } = setup();
    expect(await readConnectedWorkspace(pool, dir, current)).toEqual({
      kind: 'directory', hostId: 'dev', path: '/workspaces', directories: ['hello world', 'src'], truncated: false,
    });
    expect(assertCurrent).toHaveBeenCalledTimes(3);
  });

  it('rejects a new host identity before starting and lost access during the read', async () => {
    const { pool, current, assertCurrent, exec } = setup();
    assertCurrent.mockImplementationOnce(() => { throw new Error('changed'); });
    await expect(readConnectedWorkspace(pool, dir, current)).rejects.toThrow('changed');
    expect(exec).not.toHaveBeenCalled();
    exec.mockImplementationOnce(async () => {
      current.mockImplementation(() => { throw new Error('rejected'); });
      return { exitCode: 0, stdout: 'OK /workspaces\nD private\n' };
    });
    await expect(readConnectedWorkspace(pool, dir, current)).rejects.toThrow('rejected');
  });
});
