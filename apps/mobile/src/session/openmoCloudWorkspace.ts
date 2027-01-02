import {
  CLOUD_WORKSPACE_CHANNEL, isCloudDirectory, isCloudHostId, isScopedPeer, parseCloudWorkspaceResult,
  type CloudWorkspaceHost, type CloudWorkspaceRequest, type CloudWorkspaceResult,
} from '@cindy/device-link';
import { sessionProjectDirectory } from '@cindy/maker-shared/worktree-paths';
import type { NewSessionDraft } from './newSession';
import type { RemoteSession } from './types';

export interface CloudProject {
  deviceId: string;
  hostId: string;
  name: string;
  path: string;
}

type Directory = Extract<CloudWorkspaceResult, { kind: 'directory' }>;
export type CloudBrowserPage =
  | { kind: 'hosts'; hosts: CloudWorkspaceHost[] }
  | (Directory & { host: CloudWorkspaceHost });

export interface CloudReader {
  deviceId: string;
  openLink(id: string): Promise<unknown>;
  invoke(id: string, channel: string, args: unknown[]): Promise<unknown>;
  current(): boolean;
}

export function projectShortcut(
  workingDir: string,
  rows: readonly { session: Pick<RemoteSession, 'remoteHostId' | 'id'> }[],
) {
  const hosts = new Set(rows.map(row => row.session.remoteHostId || null));
  if (!rows.some(row => row.session.remoteHostId)) return { workingDir };
  if (hosts.size !== 1) return { cloudSource: 'choose', deviceExplicit: '1' };
  return { cloudSource: rows[0].session.id, deviceExplicit: '1' };
}

export function cloudProjectFromSession(
  deviceId: string, sourceId: string, sessions: readonly RemoteSession[],
): CloudProject | null {
  if (!deviceId || isScopedPeer(deviceId) || sourceId === 'choose') return null;
  const source = sessions.find(session => session.id === sourceId);
  const hostId = source?.remoteHostId;
  if (!source || source.status !== 'active' || source.workspaceKind !== 'project' || !isCloudHostId(hostId)
      || (source.deviceLinkDeviceId && source.deviceLinkDeviceId !== deviceId)) return null;
  const path = sessionProjectDirectory(source);
  return isCloudDirectory(path) ? { deviceId, hostId, name: hostId, path } : null;
}

export function cloudProjectPatch(project: CloudProject): Partial<NewSessionDraft> {
  return {
    workspaceKind: 'project', workingDir: project.path, cloudWorkspace: project,
    extraDirs: [], agentDeviceId: null, pluginEngine: null, modelGroup: null, selectedSkill: null,
    permissionMode: 'ask',
  };
}

export function isCloudDraftValid(draft: NewSessionDraft, deviceId?: string): boolean {
  const target = draft.cloudWorkspace;
  if (target == null) return true;
  return !!target.deviceId && !isScopedPeer(target.deviceId) && (deviceId === undefined || target.deviceId === deviceId)
    && isCloudHostId(target.hostId) && isCloudDirectory(target.path)
    && draft.workspaceKind === 'project' && draft.workingDir === target.path
    && !draft.agentDeviceId && !draft.pluginEngine && !draft.extraDirs?.length && !draft.modelGroup;
}

export function cloudParent(path: string): string | null {
  if (path === '/') return null;
  return path.slice(0, path.lastIndexOf('/')) || '/';
}

export async function readCloudPage(
  reader: CloudReader,
  host?: CloudWorkspaceHost,
  path?: string,
): Promise<CloudBrowserPage> {
  const check = () => {
    if (!reader.deviceId || isScopedPeer(reader.deviceId) || !reader.current()) throw new Error('CLOUD_TARGET_CHANGED');
  };
  check();
  await reader.openLink(reader.deviceId);
  const fetchPage = async (request: CloudWorkspaceRequest) => {
    check();
    const raw = await reader.invoke(reader.deviceId, CLOUD_WORKSPACE_CHANNEL, [request]);
    check();
    const result = parseCloudWorkspaceResult(request, raw);
    if (!result) throw new Error('INVALID_CLOUD_RESULT');
    return result;
  };
  if (!host) {
    const result = await fetchPage({ action: 'hosts' });
    if (result.kind !== 'hosts') throw new Error('INVALID_CLOUD_RESULT');
    return result;
  }
  const directory = async (folder: string): Promise<CloudBrowserPage> => {
    if (folder !== '~' && !isCloudDirectory(folder)) throw new Error('INVALID_CLOUD_DIRECTORY');
    const result = await fetchPage({ action: 'directory', hostId: host.id, path: folder });
    if (result.kind !== 'directory') throw new Error('INVALID_CLOUD_RESULT');
    return { ...result, host };
  };
  if (path || host.kind !== 'codespaces') return directory(path ?? '~');
  try {
    return await directory('/workspaces');
  } catch (error) {
    if (!(error instanceof Error) || !error.message.includes('CLOUD_WORKSPACE_UNAVAILABLE')) throw error;
    return directory('~');
  }
}
