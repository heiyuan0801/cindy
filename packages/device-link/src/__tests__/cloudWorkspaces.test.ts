import { describe, expect, it } from 'vitest';
import { CLOUD_WORKSPACE_CHANNEL, parseCloudWorkspaceRequest, parseCloudWorkspaceResult } from '../cloudWorkspaces.js';
import { REMOTE_INVOKE_ALLOWLIST } from '../allowlist.js';

describe('connected cloud workspaces', () => {
  const dir = { action: 'directory', hostId: 'dev', path: '/workspaces/my app' } as const;

  it('adds only the read request and strips private host properties', () => {
    expect(REMOTE_INVOKE_ALLOWLIST.has(CLOUD_WORKSPACE_CHANNEL)).toBe(true);
    expect(REMOTE_INVOKE_ALLOWLIST.has('maker:remote-ssh:connect')).toBe(false);
    expect(REMOTE_INVOKE_ALLOWLIST.has('maker:remote-ssh:list-remote-dir')).toBe(false);
    const item = { id: 'dev', name: 'Test', kind: 'ssh' };
    expect(parseCloudWorkspaceResult({ action: 'hosts' }, {
      kind: 'hosts', hosts: [{ ...item, hostname: 'internal', config: {} }],
    })).toEqual({ kind: 'hosts', hosts: [item] });
  });

  it('accepts home or a normalized absolute directory and rejects unrelated actions', () => {
    expect(parseCloudWorkspaceRequest(dir)).toEqual(dir);
    expect(parseCloudWorkspaceRequest({ ...dir, path: '~' })).toMatchObject({ path: '~' });
    for (const path of ['', 'repo', '/a/../b', '/a//b', '/a/./b', '/a\nb', '/a\0b', ' ~/repo', '/' + 'a'.repeat(2048)]) {
      expect(parseCloudWorkspaceRequest({ ...dir, path })).toBeNull();
    }
    expect(parseCloudWorkspaceRequest({ ...dir, action: 'start' })).toBeNull();
    expect(parseCloudWorkspaceRequest({ ...dir, command: 'exec' })).toBeNull();
  });

  it('rejects wrong hosts, path components and unbounded replies', () => {
    const result = { kind: 'directory', hostId: dir.hostId, path: dir.path, directories: ['a'], truncated: false };
    expect(parseCloudWorkspaceResult(dir, result)).toEqual(result);
    expect(parseCloudWorkspaceResult(dir, { ...result, hostId: 'other' })).toBeNull();
    for (const directories of [['.'], ['..'], ['a/b'], ['\n'], Array(257).fill('directory')]) {
      expect(parseCloudWorkspaceResult(dir, { ...result, directories })).toBeNull();
    }
  });
});
