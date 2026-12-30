import { afterEach, describe, expect, it } from 'vitest';

import i18n, { DEFAULT_LOCALE, SUPPORTED_LOCALES } from '../index';

afterEach(async () => {
  await i18n.changeLanguage(DEFAULT_LOCALE);
});

describe('OpenMo desktop account copy', () => {
  it.each(SUPPORTED_LOCALES)('distinguishes the website account from the upstream gateway in %s', async (locale) => {
    await i18n.changeLanguage(locale);
    const signIn = i18n.t('login.openmo.cloud');
    expect(signIn).toContain('OpenMo');
    expect(i18n.t('settings.userProfile.local.signIn')).toBe(signIn);
    expect(i18n.t('onboarding.connectProvider.cindy.loginTitle')).toBe(signIn);
    expect(i18n.t('login.openmo.cloudHint')).toContain('openmo.dev');
    expect(i18n.t('settings.providers.xd.title')).toBe('Cindy AI');
    for (const key of [
      'login.openmo.title',
      'firstRunGuide.title.new',
      'firstRunGuide.cindy3d.pages.welcome.title',
      'menubar.ui.openApp',
      'settings.about.description',
    ]) {
      expect(i18n.t(key), key).toContain('OpenMo');
    }
  });
});
