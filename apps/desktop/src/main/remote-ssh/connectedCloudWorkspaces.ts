import {
  isCloudDirectory, isCloudDirectoryName, isCloudHostId,
  type CloudWorkspaceHost, type CloudWorkspaceRequest, type CloudWorkspaceResult,
} from '@cindy/device-link';
import type { RemoteHost } from '@cindy/maker-remote-ssh';
import { listRemoteDir, withReadySshHost } from './sshConnectedPathCore.js';
import type { HostSnapshotWithPrefs } from './remoteSshSnapshotCore.js';

interface WorkspacePool {
  list: () => readonly Pick<HostSnapshotWithPrefs, 'status' | 'config'>[];
  get: (id: string) => RemoteHost | undefined;
}

export async function readConnectedWorkspace(
  pool: WorkspacePool,
  request: CloudWorkspaceRequest,
  current: () => void,
): Promise<CloudWorkspaceResult> {
  current();
  const hosts: CloudWorkspaceHost[] = [];
  for (const { status, config } of pool.list()) {
    if (status !== 'ready' || config.deviceHost || !isCloudHostId(config.id)) continue;
    const name = config.displayName?.trim() || config.id;
    hosts.push({
      id: config.id,
      name: name.length <= 256 && !/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u.test(name) ? name : config.id,
      kind: config.hostname.endsWith('.codespaces.openmo.invalid') ? 'codespaces' : 'ssh',
    });
    if (hosts.length === 128) break;
  }
  if (request.action === 'hosts') return { kind: 'hosts', hosts };
  if (!hosts.some(host => host.id === request.hostId)) throw new Error('SSH_NOT_CONNECTED');
  return withReadySshHost(request.hostId, current, pool.get,
    async host => (await host.captureReadyHostKey()).assertCurrent, async (host, check) => {
      const { resolvedPath, entries } = await listRemoteDir(host, request.path, check);
      if (!isCloudDirectory(resolvedPath)) throw new Error('INVALID_REMOTE_DIRECTORY');
      const directories = [...new Set(entries.map(entry => entry.name).filter(isCloudDirectoryName))];
      return {
        kind: 'directory' as const, hostId: request.hostId, path: resolvedPath,
        directories: directories.slice(0, 256), truncated: directories.length > 256,
      };
    });
}
