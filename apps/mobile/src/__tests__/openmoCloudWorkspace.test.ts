import { describe, expect, it, vi } from 'vitest';
import { CLOUD_WORKSPACE_CHANNEL, sharedTaskGuestPeer, type CloudWorkspaceHost } from '@cindy/device-link';
import { cloudParent, cloudProjectFromSession, cloudProjectPatch, isCloudDraftValid, projectShortcut, readCloudPage } from '@/session/openmoCloudWorkspace';
import { buildRemoteCreateSessionOptions, DEFAULT_NEW_SESSION_DRAFT, sessionFromCreateResult } from '@/session/newSession';

const host: CloudWorkspaceHost = { id: 'cs-1', name: 'Team', kind: 'codespaces' };
const project = { deviceId: 'desktop', hostId: host.id, name: host.name, path: '/workspaces/app' };
const directory = { kind: 'directory', hostId: host.id, path: '/workspaces', directories: ['app'], truncated: false };
const reader = () => ({
  deviceId: project.deviceId, invoke: vi.fn(), current: vi.fn(() => true), openLink: vi.fn(async () => undefined),
});

describe('phone cloud projects', () => {
  it('restores home shortcuts from this computer only and never guesses when a folder exists on two hosts', () => {
    const session = sessionFromCreateResult({ sessionId: 'existing' }, {
      ...DEFAULT_NEW_SESSION_DRAFT, ...cloudProjectPatch(project),
    });
    const rows = [{ session }];
    expect(projectShortcut(project.path, rows)).toEqual({ cloudSource: 'existing', deviceExplicit: '1' });
    expect(projectShortcut(project.path, [...rows, { session: { id: 'local' } }]))
      .toEqual({ cloudSource: 'choose', deviceExplicit: '1' });
    expect(projectShortcut(project.path, [{ session: { id: 'local' } }])).toEqual({ workingDir: project.path });
    expect(cloudProjectFromSession('desktop', session.id, [session])).toMatchObject({ hostId: host.id, path: project.path });
    expect(cloudProjectFromSession('other', session.id, [{ ...session, deviceLinkDeviceId: 'desktop' }])).toBeNull();
    expect(cloudProjectFromSession('desktop', session.id, [])).toBeNull();
  });

  it('discovers connected hosts on demand, then opens the Codespace workspace', async () => {
    const r = reader();
    r.invoke.mockResolvedValueOnce({ kind: 'hosts', hosts: [host] }).mockResolvedValueOnce(directory);
    expect(await readCloudPage(r)).toEqual({ kind: 'hosts', hosts: [host] });
    expect(await readCloudPage(r, host)).toEqual({ ...directory, host });
    expect(r.invoke.mock.calls).toEqual([
      ['desktop', CLOUD_WORKSPACE_CHANNEL, [{ action: 'hosts' }]],
      ['desktop', CLOUD_WORKSPACE_CHANNEL, [{ action: 'directory', hostId: 'cs-1', path: '/workspaces' }]],
    ]);
    expect(cloudParent('/workspaces/app')).toBe('/workspaces');
    expect(cloudParent('/workspaces')).toBe('/');
    expect(cloudParent('/')).toBeNull();
  });

  it('falls back to the same host home only on unavailable default folder', async () => {
    const r = reader();
    r.invoke.mockRejectedValueOnce(new Error('CLOUD_WORKSPACE_UNAVAILABLE')).mockResolvedValueOnce({ ...directory, path: '/home/test' });
    expect(await readCloudPage(r, host)).toMatchObject({ path: '/home/test', host });
    expect(r.invoke.mock.calls[1][2]).toEqual([{ action: 'directory', hostId: 'cs-1', path: '~' }]);
    r.invoke.mockRejectedValueOnce(new Error('ACCESS_REVOKED'));
    await expect(readCloudPage(r, host)).rejects.toThrow('ACCESS_REVOKED');
    expect(r.invoke).toHaveBeenCalledTimes(3);
  });

  it('does not browse for a guest, vanished controller or other server', async () => {
    const r = reader();
    await expect(readCloudPage({ ...r, deviceId: sharedTaskGuestPeer('task', 'guest', 'phone') })).rejects.toThrow();
    expect(r.openLink).not.toHaveBeenCalled();
    r.invoke.mockResolvedValueOnce({ ...directory, hostId: 'wrong' });
    await expect(readCloudPage(r, host)).rejects.toThrow('INVALID_CLOUD_RESULT');
    r.invoke.mockImplementationOnce(() => { r.current.mockReturnValue(false); return directory; });
    await expect(readCloudPage(r, host)).rejects.toThrow('CLOUD_TARGET_CHANGED');
    expect(r.invoke).toHaveBeenCalledTimes(2);
  });

  it.each(['claude-code', 'codex', 'pi'] as const)('keeps the host across %s creation and optimistic display', agentKind => {
    const draft = { ...DEFAULT_NEW_SESSION_DRAFT, ...cloudProjectPatch(project), agentKind, model: 'selected' };
    const options = buildRemoteCreateSessionOptions(draft);
    expect(options).toMatchObject({ workspaceKind: 'project', workingDir: project.path, remoteHostId: 'cs-1', agentKind, permissionMode: 'ask' });
    expect(options).not.toHaveProperty('agentDeviceId');
    expect(options).not.toHaveProperty('cloudWorkspace');
    expect(sessionFromCreateResult({ sessionId: 'created' }, draft)).toMatchObject({ remoteHostId: 'cs-1', workingDir: project.path });
    expect(isCloudDraftValid(draft, 'other-computer')).toBe(false);
    expect(buildRemoteCreateSessionOptions({ ...draft, cloudWorkspace: null })).not.toHaveProperty('remoteHostId');
  });

  it('refuses implicit local rerouting, wrong paths or mixed execution targets', () => {
    const draft = { ...DEFAULT_NEW_SESSION_DRAFT, ...cloudProjectPatch(project) };
    for (const patch of [
      { workingDir: '/other' }, { workspaceKind: 'dialogue' as const }, { agentDeviceId: 'other' },
      { extraDirs: ['/local'] }, { modelGroup: { id: 'local' } },
      { pluginEngine: { model: 'local', permissionMode: 'ask', providerId: 'plugin', effort: '' } },
    ]) expect(() => buildRemoteCreateSessionOptions({ ...draft, ...patch })).toThrow();
    expect(() => buildRemoteCreateSessionOptions(draft, '/local')).toThrow();
  });
});
