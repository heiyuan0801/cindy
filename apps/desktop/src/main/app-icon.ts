import { app, nativeTheme } from 'electron';
import path from 'node:path';

import { appIconArtwork } from '@cindy/maker-shared/app-icons';
import { supportsDockIconSelection, type AppearanceSettings } from '../shared/appearanceSettings.js';
import { readAppearanceSettings } from './appearance-settings-store.js';
import { resolveAppThemeIsDark } from './resolved-app-theme.js';

function dockIconPath(icon: AppearanceSettings['appIcon'], dark: boolean): string {
  const artwork = appIconArtwork(icon, dark);
  return artwork ? `app-icons/${artwork}.png` : 'icon.png';
}

let appliedIconPath: string | null = null;

export function applyDockIcon(
  settings: AppearanceSettings = readAppearanceSettings(),
  isDark?: boolean,
): void {
  if (process.platform !== 'darwin' || !app.dock) return;
  const icon = supportsDockIconSelection(process.platform) ? settings.appIcon : 'default';
  if (icon === 'default' && app.isPackaged && appliedIconPath === null) return;
  const dark = isDark ?? resolveAppThemeIsDark(nativeTheme.shouldUseDarkColors);
  const relativePath = dockIconPath(icon, dark);
  const iconPath = app.isPackaged
    ? path.join(process.resourcesPath, relativePath)
    : path.join(__dirname, icon === 'default' ? '../../assets/openmo' : '../../resources', relativePath);
  if (iconPath === appliedIconPath) return;
  try {
    app.dock.setIcon(iconPath);
    appliedIconPath = iconPath;
  } catch {
  }
}

export function restoreDockIconAfterShow(): void {
  appliedIconPath = null;
  applyDockIcon();
}
