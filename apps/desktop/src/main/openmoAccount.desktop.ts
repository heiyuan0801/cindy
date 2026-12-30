import { BrowserWindow, session } from 'electron';
import { createSecureWebPreferences } from './security/secureWebPreferences.js';
import { OPENMO_ORIGIN } from '../shared/openmo.js';
import {
  OPENMO_ACCOUNT_ROUTES, openMoNavigationAllowed, openMoProfile,
  type OpenMoAccountAction, type OpenMoAccountResult,
} from '../shared/openmoAccount.js';

const partition = 'persist:openmo-website-v1';
let active: BrowserWindow | undefined;

const verifyScript = `(async () => {
  if (location.origin !== 'https://openmo.dev') return null;
  const access = localStorage.getItem('auth_token');
  if (!access) return 'signed-out';
  const response = await fetch('/api/v1/auth/me', {
    headers: { Authorization: 'Bearer ' + access },
    cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(8000)
  });
  if (response.status === 401) return 'signed-out';
  if (!response.ok) return null;
  const { data } = await response.json();
  if (localStorage.getItem('auth_token') !== access) return null;
  return { id: data.id, email: data.email, username: data.username, balance: data.balance };
})()`;

const logoutScript = `(async () => {
  if (location.origin !== 'https://openmo.dev') return;
  const refresh_token = localStorage.getItem('refresh_token');
  if (!refresh_token) return;
  await fetch('/api/v1/auth/logout', {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(4000),
    headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ refresh_token })
  });
})()`;

export async function openMoAccountWindow(parent: BrowserWindow, action: OpenMoAccountAction): Promise<OpenMoAccountResult> {
  if (active) {
    if (!active.isDestroyed() && active.isVisible()) active.focus();
    return { status: 'cancelled' };
  }
  const isolated = session.fromPartition(partition);
  isolated.setPermissionCheckHandler(() => false);
  isolated.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  const silent = action === 'restore' || action === 'logout';
  const portal = action === 'dashboard' || action === 'keys';
  const win = new BrowserWindow({
    show: false, parent, title: 'OpenMo · openmo.dev',
    width: portal ? 1100 : 540, height: 790, minWidth: 400, minHeight: 550,
    autoHideMenuBar: true, fullscreenable: false,
    webPreferences: createSecureWebPreferences({ session: isolated, devTools: false, webviewTag: false }),
  });
  active = win;
  const wc = win.webContents;
  wc.setWindowOpenHandler(() => ({ action: 'deny' }));
  wc.on('will-navigate', (event, url) => { if (!openMoNavigationAllowed(url)) event.preventDefault(); });
  wc.on('will-redirect', (event, url) => { if (!openMoNavigationAllowed(url)) event.preventDefault(); });
  wc.on('will-attach-webview', event => event.preventDefault());
  win.on('page-title-updated', event => event.preventDefault());
  const result = await new Promise<OpenMoAccountResult>(resolve => {
    let finished = false;
    let checking = false;
    let last: OpenMoAccountResult = { status: 'cancelled' };
    let timer: ReturnType<typeof setTimeout> | undefined;
    const deadline = setTimeout(() => finish({ status: 'unavailable' }), silent ? 15000 : 1200000);
    const loadDeadline = setTimeout(() => finish({ status: 'unavailable' }), 30000);
    const finish = (value: OpenMoAccountResult) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      clearTimeout(deadline);
      clearTimeout(loadDeadline);
      if (!win.isDestroyed()) win.destroy();
      resolve(value);
    };
    const later = (delay: number) => {
      clearTimeout(timer);
      if (!finished) timer = setTimeout(() => void check(), delay);
    };
    const check = async () => {
      if (checking || finished || wc.isDestroyed()) return;
      if (!wc.getURL().startsWith(OPENMO_ORIGIN + '/')) return;
      checking = true;
      try {
        const data: unknown = await wc.executeJavaScriptInIsolatedWorld(1001, [
          { code: action === 'logout' ? logoutScript : verifyScript },
        ]);
        if (finished || wc.isDestroyed() || !wc.getURL().startsWith(OPENMO_ORIGIN + '/')) return;
        if (action === 'logout') return finish({ status: 'signed-out' });
        const profile = openMoProfile(data);
        if (profile) {
          last = { status: 'connected', profile };
          if (!portal) return finish(last);
        } else if (data === 'signed-out') {
          if (action === 'restore') return finish({ status: 'signed-out' });
          if (portal) last = { status: 'signed-out' };
        } else if (silent) return finish({ status: 'unavailable' });
      } catch {
        if (silent && !finished) return finish({ status: 'unavailable' });
      } finally {
        checking = false;
        if (!finished) later(portal ? 30000 : 1800);
      }
    };
    win.once('closed', () => finish(last));
    wc.once('render-process-gone', () => finish({ status: 'unavailable' }));
    wc.on('did-finish-load', () => {
      if (finished) return;
      clearTimeout(loadDeadline);
      if (!silent) win.show();
      later(silent ? 1200 : 250);
    });
    wc.on('did-navigate-in-page', (_event, _url, top) => { if (top) later(450); });
    wc.on('did-fail-load', (_event, code, _message, _url, top) => {
      if (top && code !== -3) finish({ status: 'unavailable' });
    });
    void win.loadURL(OPENMO_ORIGIN + OPENMO_ACCOUNT_ROUTES[action]).catch(() => {
      if (!finished && !wc.isDestroyed() && !wc.isLoading() && !wc.getURL()) finish({ status: 'unavailable' });
    });
  });
  try {
    if (action === 'logout') {
      await isolated.clearData();
      return { status: 'signed-out' };
    }
    isolated.flushStorageData();
    return result;
  } finally {
    active = undefined;
  }
}
