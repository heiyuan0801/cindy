import { app, shell } from 'electron';
import { getAppCapabilities } from '../appCapabilities.js';
import { getCurrentDataOwnerId, getCurrentUserId } from '../authManager';
import { download } from '../downloader/index.js';
import {
  clearIgnoredAutoSyncSkill,
  ignoreAutoSyncSkill,
  isKnownAutoSyncCandidateSkill,
  listIgnoredAutoSyncSkills,
} from './autoSyncPreferences';
import { hasOpenMoPublicMarket, skillhubApiFetch } from './hubApi';
import { IS_OPENMO_DESKTOP } from '@cindy/maker-shared/brand-identity';
import { OPENMO_RELAY_ORIGIN } from '@cindy/device-link';
import { isAppSessionBoundaryPending, onAppSessionInvalidated } from '../appSessionState.js';
import { onOpenMoRelayChange } from '../device-link/openmoRelayIdentity.js';
import * as core from './installService';

export type { InstallParams, InstallProgressEvent, InstallResult, UninstallResult } from './installService';
export { cancelInstall, isInstalling } from './installService';

const ports = {
  userDataDir: () => app.getPath('userData'),
  getCurrentDataOwnerId: () => getCurrentDataOwnerId(),
  getCurrentUserId: () => getCurrentUserId(),
  canUseSkillHubCloud: () => getAppCapabilities().canUseSkillHubCloud,
  publicMarket: IS_OPENMO_DESKTOP ? {
    available: () => hasOpenMoPublicMarket() && !isAppSessionBoundaryPending(),
    onInvalidated: cancel => {
      const session = onAppSessionInvalidated(cancel);
      const account = onOpenMoRelayChange(cancel);
      return () => { session(); account(); };
    },
    accepts: (info, version) => !!version && info.version === version &&
      info.fileSize <= 1024 * 1024 && /^[a-f0-9]{64}$/.test(info.zipSha256) &&
      info.url === `${OPENMO_RELAY_ORIGIN}/skill-objects/${info.zipSha256}.zip`,
  } : undefined,
  fetch: skillhubApiFetch,
  download,
  clearIgnoredAutoSyncSkill: (name, userId) => clearIgnoredAutoSyncSkill(name, userId),
  trashItem: (source: string) => shell.trashItem(source),
  listIgnoredAutoSyncSkills: userId => listIgnoredAutoSyncSkills(userId),
  ignoreAutoSyncSkill: (name, userId) => ignoreAutoSyncSkill(name, userId),
  isKnownAutoSyncCandidateSkill: (name, userId) => isKnownAutoSyncCandidateSkill(name, userId),
} satisfies core.SkillInstallPorts & core.SkillUninstallPorts;

export const install = core.install.bind(null, ports);
export const uninstall = core.uninstall.bind(null, ports);
export const retryUninstallCleanup = core.retryUninstallCleanup.bind(null, ports);
export const listPendingUninstallCleanups = core.listPendingUninstallCleanups.bind(null, ports);
