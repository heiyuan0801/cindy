export const CLOUD_WORKSPACE_CHANNEL = 'device-link:cloud-workspaces:v1';

export type CloudWorkspaceRequest =
  | { action: 'hosts' }
  | { action: 'directory'; hostId: string; path: string };

export interface CloudWorkspaceHost {
  id: string;
  name: string;
  kind: 'ssh' | 'codespaces';
}

export type CloudWorkspaceResult =
  | { kind: 'hosts'; hosts: CloudWorkspaceHost[] }
  | { kind: 'directory'; hostId: string; path: string; directories: string[]; truncated: boolean };

const plain = (value: unknown, limit: number): value is string =>
  typeof value === 'string' && !!value && value.length <= limit && value === value.trim() &&
  !/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u.test(value);

export function isCloudHostId(value: unknown): value is string {
  return plain(value, 256) && !/[\\/]/.test(value);
}

export function isCloudDirectory(value: unknown): value is string {
  return plain(value, 2048) && value.startsWith('/') && (value === '/' ||
    value.slice(1).split('/').every(name => name !== '' && name !== '..' && name !== '.'));
}

export function isCloudDirectoryName(value: unknown): value is string {
  return plain(value, 255) && !value.includes('/') && value !== '.' && value !== '..';
}

export function parseCloudWorkspaceRequest(raw: unknown): CloudWorkspaceRequest | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  if (r.action === 'hosts' && Object.keys(r).length === 1) return { action: 'hosts' };
  if (r.action !== 'directory' || Object.keys(r).length !== 3 || !isCloudHostId(r.hostId)
      || !(r.path === '~' || isCloudDirectory(r.path))) return null;
  return { action: 'directory', hostId: r.hostId, path: r.path };
}

export function parseCloudWorkspaceResult(request: CloudWorkspaceRequest, raw: unknown): CloudWorkspaceResult | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  if (request.action === 'hosts' && r.kind === 'hosts' && Array.isArray(r.hosts) && r.hosts.length <= 128) {
    const hosts: CloudWorkspaceHost[] = [];
    for (const item of r.hosts) {
      if (!item || !isCloudHostId(item.id) || !plain(item.name, 256) ||
          (item.kind !== 'ssh' && item.kind !== 'codespaces') || hosts.some(host => host.id === item.id)) return null;
      hosts.push({ id: item.id, name: item.name, kind: item.kind });
    }
    return { kind: 'hosts', hosts };
  }
  if (request.action === 'directory' && r.kind === 'directory' && r.hostId === request.hostId &&
      isCloudDirectory(r.path) && Array.isArray(r.directories) && r.directories.length <= 256 &&
      r.directories.every(isCloudDirectoryName) && typeof r.truncated === 'boolean') {
    return { kind: 'directory', hostId: request.hostId, path: r.path, directories: r.directories, truncated: r.truncated };
  }
  return null;
}
