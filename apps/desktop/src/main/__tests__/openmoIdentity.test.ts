import { mkdtempSync, mkdirSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

describe('OpenMo desktop identity', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.stubGlobal('__OPENMO_DESKTOP__', true);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it('keeps analytics off when accepting terms on a new OpenMo profile', async () => {
    const { normalize, analyticsConsentGranted } = await import('../analyticsPreferenceStoreCore');
    expect(analyticsConsentGranted(normalize({ privacyConsentAccepted: true }))).toBe(false);
    expect(analyticsConsentGranted(normalize({ privacyConsentAccepted: true, analyticsEnabled: true }))).toBe(true);
  });

  it('uses its own product, data directories, keychain and link handler', async () => {
    const { BRAND_IDENTITY, allUserDataDirNames, brandAppId, legacyBrandUserDataDirNames } =
      await import('@cindy/maker-shared/brand-identity');
    const { DEEP_LINK_SCHEMES, buildTaskDeepLink, matchLaunchDeepLinkPrefix, isDeepLinkUrl } = await import('../../shared/deepLinkSchemes');
    const { resolveRegionUserDataDirName } = await import('../regionUserData');
    const { resolveDevKeychainDecision } = await import('../devKeychainName');
    const { resolveSingleInstanceLockUserDataDir } = await import('../devCliFlags');
    const { MANAGED_WORKTREE_DIR_NAMES, isManagedWorktreeDirectoryName } = await import('@cindy/maker-shared/worktree-paths');
    expect(MANAGED_WORKTREE_DIR_NAMES).toEqual(['.openmo-worktrees']);
    expect(isManagedWorktreeDirectoryName('.cindy-worktrees')).toBe(false);
    expect(isManagedWorktreeDirectoryName('.xdt-worktrees')).toBe(false);
    expect(BRAND_IDENTITY.displayName).toBe('OpenMo');
    expect(brandAppId()).toBe('dev.openmo.desktop');
    expect(DEEP_LINK_SCHEMES).toEqual(['openmo']);
    expect(matchLaunchDeepLinkPrefix('OPENMO://session/sample')).toBe('openmo://');
    expect(matchLaunchDeepLinkPrefix('cindy://session/sample')).toBeNull();
    expect(isDeepLinkUrl('cindy://session/sample')).toBe(true);
    expect(buildTaskDeepLink('sample')).toBe('openmo://session/sample');
    expect(legacyBrandUserDataDirNames()).toEqual([]);
    for (const [region, expected] of [['global', 'OpenMo'], ['cn', 'OpenMoCN'], ['dev', 'OpenMoDev']] as const) {
      expect(allUserDataDirNames(region)).toEqual([expected]);
      const dir = resolveRegionUserDataDirName({ region, isPackaged: true, argv: [] }) ?? BRAND_IDENTITY.userDataDirName;
      expect(resolveSingleInstanceLockUserDataDir({ userDataDir: dir, isPackaged: true })).toBe(expected);
    }
    const claimMarker = vi.fn(() => 'claimed' as const);
    expect(resolveDevKeychainDecision({
      isPackaged: false, isolated: true, hasDirOverride: true,
      io: { claimMarker, readMarker: () => ({ kind: 'absent' }), profileHasData: () => false, flushProfileDir: () => true },
    })).toEqual({ kind: 'rename', appName: 'OpenMoDev' });
    expect(claimMarker).toHaveBeenCalledWith('OpenMoDev');
  });

  it('rejects official profiles and removes inherited Cindy runtime paths without touching external CLI homes', async () => {
    const { assertIndependentDesktopProfile, isolateDesktopEnvironment } = await import('../devCliFlags');
    const root = mkdtempSync(join(tmpdir(), 'openmo-profile-'));
    try {
      const upstream = join(root, 'Cindy');
      mkdirSync(upstream);
      const alias = join(root, 'other');
      symlinkSync(upstream, alias, 'junction');
      for (const dir of ['Cindy', 'CindyGlobal', 'CindyDev', 'xdt-maker', 'CindyGlobal-dev2-preview', 'other']) {
        expect(() => assertIndependentDesktopProfile(join(root, dir), root)).toThrow(/separate profile/);
      }
      expect(() => assertIndependentDesktopProfile(join(root, 'OpenMo'), root)).not.toThrow();
      const env = {
        CODEX_HOME: join(alias, 'codex-home'),
        XDT_BROWSER_RUNTIME_DIR: join(upstream, 'browser-runtime'),
        CLAUDE_CONFIG_DIR: join(root, 'external-cli'),
        XDT_CC_DEBUG_FILE: join(upstream, 'logs', 'debug'),
        XDT_CODEX_API_KEY: 'fixture',
      };
      isolateDesktopEnvironment(env, root);
      expect(env).toEqual({ CLAUDE_CONFIG_DIR: join(root, 'external-cli') });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
