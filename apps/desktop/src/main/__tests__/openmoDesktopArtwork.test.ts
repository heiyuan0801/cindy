import path from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const app = vi.hoisted(() => ({ isPackaged: true, dock: { setIcon: vi.fn() } }));
vi.mock('electron', () => ({ app, nativeTheme: { shouldUseDarkColors: false } }));
vi.mock('../appearance-settings-store.js', () => ({ readAppearanceSettings: () => ({ appIcon: 'cat' }) }));

beforeEach(() => {
  vi.stubGlobal('__OPENMO_DESKTOP__', true);
  vi.stubGlobal('process', { ...process, platform: 'darwin', resourcesPath: '/resources' });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

it('keeps stored Dock choices intact and leaves the OpenMo application icon to macOS', async () => {
  app.isPackaged = true;
  const { applyDockIcon, restoreDockIconAfterShow } = await import('../app-icon');
  const { APP_ICONS, normalizeAppearanceSettings, supportsDockIconSelection } =
    await import('../../shared/appearanceSettings');
  expect(supportsDockIconSelection('darwin')).toBe(false);
  for (const appIcon of APP_ICONS) {
    const settings = normalizeAppearanceSettings({ appIcon });
    applyDockIcon(settings, false);
    applyDockIcon(settings, true);
    expect(settings.appIcon).toBe(appIcon);
  }
  restoreDockIconAfterShow();
  expect(app.dock.setIcon).not.toHaveBeenCalled();
});

it('uses only the OpenMo development icon even when a previous artwork ID is set', async () => {
  app.isPackaged = false;
  const { applyDockIcon } = await import('../app-icon');
  applyDockIcon();
  applyDockIcon(undefined, true);
  expect(app.dock.setIcon).toHaveBeenCalledOnce();
  expect(app.dock.setIcon).toHaveBeenCalledWith(expect.stringContaining(path.join('assets', 'openmo', 'icon.png')));
});

it('keeps saved character wallpapers and playlists without presenting them as OpenMo presets', async () => {
  const { normalizeAppearanceSettings, SELECTABLE_WALLPAPER_IDS, RETIRED_WALLPAPER_IDS } =
    await import('../../shared/appearanceSettings');
  const { isPlaylistBuiltin } = await import('../../shared/wallpaperPlaylist');
  expect(SELECTABLE_WALLPAPER_IDS).toContain('custom');
  expect(SELECTABLE_WALLPAPER_IDS).toContain('ocean-clouds');
  expect(SELECTABLE_WALLPAPER_IDS.some(id => id.startsWith('cindy-'))).toBe(false);
  expect(RETIRED_WALLPAPER_IDS).toHaveLength(8);
  for (const wallpaperId of RETIRED_WALLPAPER_IDS) {
    expect(isPlaylistBuiltin(wallpaperId)).toBe(true);
    expect(normalizeAppearanceSettings({ wallpaperId }).wallpaperId).toBe(wallpaperId);
  }
});

it('brands only the default privacy screen and preserves black and custom screens', async () => {
  const { privacyScreenHtml } = await import('../remote-desktop/privacyScreenHtml');
  const html = privacyScreenHtml('Locked', 'Unlock');
  expect(html).toContain('alt="OpenMo"');
  expect(html).not.toContain('Cindy');
  expect(privacyScreenHtml('Locked', 'Unlock', 'custom')).toBe(html);
  expect(privacyScreenHtml('Locked', 'Unlock', 'black')).not.toContain('<img');
  const custom = privacyScreenHtml('Locked', 'Unlock', 'custom', 'data:image/png;base64,AA==');
  expect(custom).toContain('<img src="data:image/png;base64,AA==" alt="">');
  expect(custom).not.toContain('OpenMo');
});
