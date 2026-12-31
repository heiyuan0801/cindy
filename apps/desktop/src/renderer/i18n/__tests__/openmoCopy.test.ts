import { afterEach, describe, expect, it } from 'vitest';

import i18n, { DEFAULT_LOCALE, SUPPORTED_LOCALES } from '../index';

afterEach(async () => {
  await i18n.changeLanguage(DEFAULT_LOCALE);
});

describe('OpenMo desktop account copy', () => {
  it.each(SUPPORTED_LOCALES)('identifies the OpenMo relay in settings and route details in %s', async locale => {
    await i18n.changeLanguage(locale);
    for (const key of ['relay.summary.official', 'v2.relay.official', 'v2.providers.relayRole.officialFull']) {
      expect(i18n.getResource(locale, 'common', 'settings.remoteControl.' + key), key).toContain('OpenMo');
    }
    const relay = i18n.getResource(locale, 'common', 'settings.remoteControl.relay');
    expect(relay.description).toContain('relay.openmo.dev');
    expect(JSON.stringify(relay)).not.toMatch(/Cindy|上游中/);
  });

  it.each(SUPPORTED_LOCALES)('provides model authorization and billing actions in %s without fallback', async locale => {
    await i18n.changeLanguage(locale);
    const keys = [
      'openmo.ready', 'openmo.retryModels', 'openmo.refresh', 'openmo.recharge', 'openmo.history',
      'openmo.changeModels', 'openmo.connectModels', 'openmo.copyId',
      'openmo.billing.title', 'openmo.billing.menuItem', 'openmo.billing.paygBadge',
      'openmo.billing.topUpOnline', 'openmo.billing.subscriptionTitle',
      'openmo.billing.subscriptionClosedBadge', 'openmo.billing.subscriptionClosedDesc',
      'openmo.billing.paygSectionTitle', 'openmo.billing.rateMultiplierLabel',
      'openmoAuthorize.privacy', 'login.openmo.subtitle',
      'login.openmo.cloudHint', 'onboarding.connectProvider.cindy.loginDesc',
    ];
    for (const key of keys) {
      const copy = i18n.getResource(locale, 'common', key);
      expect(copy, key).toMatch(/\S/);
      expect(copy, key).not.toMatch(/cindy/i);
    }
    expect(i18n.getResource(locale, 'common', 'openmo.ready')).toContain('{{total}}');
    expect(i18n.t('openmo.ready', { total: 17 })).toContain('17');
    expect(i18n.t('openmo.changeModels')).not.toBe(i18n.t('openmo.connectModels'));
  });

  it('explains optional model billing and single-use link privacy before approval', async () => {
    await i18n.changeLanguage('zh-CN');
    expect(i18n.t('openmoAuthorize.privacy')).toMatch(/余额.*授权可选.*所选密钥计费.*勿分享/);
    expect(i18n.t('login.openmo.cloudHint')).toContain('仅登录');
    expect(i18n.t('login.openmo.subtitle')).toContain('本地模式');
    expect(i18n.t('onboarding.connectProvider.cindy.loginDesc')).toContain('其他渠道');
    expect(i18n.t('openmo.ready', { total: 7 })).toBe('已有 7 个模型可用');
    expect(i18n.t('openmo.refresh')).toBe('刷新');
    await i18n.changeLanguage('en');
    expect(i18n.t('openmoAuthorize.privacy')).toMatch(/balance.*If you allow model access.*billed.*key you select.*private/);
  });

  it.each(SUPPORTED_LOCALES)('distinguishes the website account from the upstream gateway in %s', async (locale) => {
    await i18n.changeLanguage(locale);
    const signIn = i18n.t('login.openmo.cloud');
    expect(signIn).toContain('OpenMo');
    expect(i18n.t('settings.userProfile.local.signIn')).toBe(signIn);
    expect(i18n.t('onboarding.connectProvider.cindy.loginTitle')).toBe(signIn);
    expect(i18n.t('login.openmo.cloudHint')).toContain('openmo.dev');
    expect(i18n.t('settings.providers.xd.title')).toBe('Cindy AI');
    expect(i18n.t('openmo.cloudUnavailable')).toContain('OpenMo');
    for (const key of ['menubar.balance.name', 'menubar.balance.quotaName', 'menubar.balance.short']) {
      expect(i18n.t(key), key).toContain('Cindy AI');
    }
    for (const key of [
      'credentialStore.dialog.stepSupport',
      'credentialStore.dialog.logsFailed',
      'login.rateLimit.support',
      'login.subagentBoundary.stepSupport',
    ]) {
      expect(i18n.t(key), key).not.toContain('feedback@cindy.app');
    }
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
