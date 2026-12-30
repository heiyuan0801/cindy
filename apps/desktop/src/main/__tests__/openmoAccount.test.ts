import { EventEmitter } from 'node:events';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { isOpenMoAccountAction, openMoNavigationAllowed, openMoProfile } from '../../shared/openmoAccount';

const site = vi.hoisted(() => ({
  clearData: vi.fn(async () => undefined),
  flushStorageData: vi.fn(),
  setPermissionCheckHandler: vi.fn(),
  setPermissionRequestHandler: vi.fn(),
  reply: vi.fn(),
}));
let active: SiteWindow;
class SiteWindow extends EventEmitter {
  url = '';
  shown = false;
  destroyed = false;
  webContents = Object.assign(new EventEmitter(), {
    setWindowOpenHandler: vi.fn(), getURL: () => this.url,
    isDestroyed: () => this.destroyed, isLoading: () => false,
    executeJavaScriptInIsolatedWorld: site.reply,
  });
  constructor(readonly options: Electron.BrowserWindowConstructorOptions) {
    super();
  }
  async loadURL(url: string) {
    this.url = url;
    this.webContents.emit('did-finish-load');
  }
  show() { this.shown = true; }
  isVisible() { return this.shown; }
  focus() {}
  isDestroyed() { return this.destroyed; }
  destroy() { this.destroyed = true; this.emit('closed'); }
}
vi.mock('electron', () => ({
  session: { fromPartition: (partition: string) => {
    expect(partition).toMatch(/^(?:persist:openmo-website-v1|openmo-grant-[\da-f-]{36})$/);
    return site;
  } },
  BrowserWindow: vi.fn(function (options: Electron.BrowserWindowConstructorOptions) {
    active = new SiteWindow(options);
    return active;
  }),
}));
import { openMoAccountWindow } from '../openmoAccount.desktop';

const parent = {} as Electron.BrowserWindow;
describe('OpenMo account window', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => {
    if (active && !active.destroyed) active.destroy();
    vi.clearAllMocks();
    vi.useRealTimers();
  });

  it('only accepts named actions, permitted origins and bounded profile fields', () => {
    expect(isOpenMoAccountAction('login')).toBe(true);
    for (const input of ['constructor', '__proto__', {}, 'https://openmo.dev']) expect(isOpenMoAccountAction(input)).toBe(false);
    expect(openMoNavigationAllowed('https://openmo.dev/login')).toBe(true);
    for (const url of ['https://openmo.dev.example.org', 'https://u@openmo.dev', 'http://openmo.dev', 'file:///test', 'blob:https://openmo.dev/id']) {
      expect(openMoNavigationAllowed(url)).toBe(false);
    }
    expect(openMoProfile({ id: -1, username: 'Test' })).toBeNull();
    expect(openMoProfile({ id: 1, email: 'a@example.org', extra: 'private' })).toEqual({
      id: '1', name: 'a@example.org', email: 'a@example.org', balance: null,
    });
  });

  it('keeps the user on the official site until identity is verified, including a zero balance', async () => {
    site.reply.mockResolvedValueOnce('signed-out').mockResolvedValueOnce({ id: 12, username: 'Tester', balance: 0, extra: 'private' });
    const result = openMoAccountWindow(parent, 'login');
    expect(active.options.webPreferences).toMatchObject({ sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true, devTools: false });
    expect(active.options.webPreferences?.preload).toBeUndefined();
    expect(active.url).toBe('https://openmo.dev/login');
    await vi.advanceTimersByTimeAsync(300);
    expect(active.destroyed).toBe(false);
    expect(await openMoAccountWindow(parent, 'keys')).toEqual({ status: 'cancelled' });
    await vi.advanceTimersByTimeAsync(2000);
    await expect(result).resolves.toEqual({ status: 'connected', profile: { id: '12', email: '', name: 'Tester', balance: 0 } });
    expect(active.destroyed).toBe(true);
  });

  it('does not evaluate the profile request in an external OAuth page', async () => {
    const result = openMoAccountWindow(parent, 'login');
    active.url = 'https://accounts.google.com/';
    await vi.advanceTimersByTimeAsync(1000);
    expect(site.reply).not.toHaveBeenCalled();
    active.destroy();
    await expect(result).resolves.toEqual({ status: 'cancelled' });
  });

  it('uses the same consent flow inside the password window without reading the website credentials', async () => {
    const profile = { id: '12', name: 'Tester', email: 'a@example.org', balance: 0 };
    const url = 'https://openmo.dev/desktop/authorize?request_id=example';
    const authorize = vi.fn<NonNullable<Parameters<typeof openMoAccountWindow>[2]>>()
      .mockResolvedValueOnce({ status: 'pending', url, userCode: 'ABCD-EFGH' })
      .mockResolvedValueOnce({ status: 'connected', profile });
    const result = openMoAccountWindow(parent, 'login', authorize);
    await vi.advanceTimersByTimeAsync(300);
    expect(active.url).toBe(url);
    expect(authorize.mock.calls).toEqual([['start'], ['poll']]);
    expect(site.reply).not.toHaveBeenCalled();
    expect(site.clearData).toHaveBeenCalledOnce();
    expect(await result).toEqual({ status: 'connected', profile, desktopSession: true });
  });

  it('distinguishes offline restore from logout, and clears only the account partition on logout', async () => {
    site.reply.mockRejectedValue(new Error('offline'));
    const restore = openMoAccountWindow(parent, 'restore');
    expect(active.shown).toBe(false);
    await vi.advanceTimersByTimeAsync(1500);
    await expect(restore).resolves.toEqual({ status: 'unavailable' });
    expect(site.clearData).not.toHaveBeenCalled();
    const logout = openMoAccountWindow(parent, 'logout');
    await vi.advanceTimersByTimeAsync(1500);
    await expect(logout).resolves.toEqual({ status: 'signed-out' });
    expect(site.clearData).toHaveBeenCalledOnce();
  });
});
