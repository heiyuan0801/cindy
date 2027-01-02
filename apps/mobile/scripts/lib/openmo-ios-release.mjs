import { createRequire } from 'node:module';

const plist = createRequire(import.meta.url)('@expo/plist').default;
export const BUNDLE = 'dev.openmo.mobile';
const APPLE = 'com.apple.developer.applesignin';
const GROUPS = 'com.apple.security.application-groups';
const TEAM = 'com.apple.developer.team-identifier';
const UUID = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;

export function check(ok, reason) {
  if (!ok) throw new Error(reason);
}

function matchesSet(values, expected) {
  return Array.isArray(values) && values.length === expected.length && new Set(values).size === expected.length
    && expected.every(item => values.includes(item));
}

export function iosCapabilities(env) {
  const flag = name => {
    const value = env[name] || '0';
    check(['0', '1'].includes(value), 'Invalid ' + name);
    return value === '1';
  };
  const push = flag('OPENMO_PUSH');
  const notificationExtensions = flag('OPENMO_IOS_NOTIFICATION_EXTENSIONS');
  check(!notificationExtensions || push, 'OPENMO_IOS_NOTIFICATION_EXTENSIONS requires OPENMO_PUSH=1');
  const apple = flag('OPENMO_APPLE_SIGNIN');
  const widgets = flag('OPENMO_IOS_WIDGETS');
  const sharing = flag('OPENMO_IOS_SHARE_EXTENSION');
  const aps = push ? env.OPENMO_IOS_APS_ENV || 'production' : undefined;
  check(!push || ['production', 'development'].includes(aps), 'Invalid APNs environment');
  const targets = [BUNDLE];
  if (widgets) targets.push(BUNDLE + '.OpenMoHomeWidgets');
  if (sharing) targets.push(BUNDLE + '.expo-sharing-extension');
  if (notificationExtensions) targets.push(BUNDLE + '.OpenMoNotificationService', BUNDLE + '.OpenMoNotificationContent');
  return { push, notificationExtensions, apple, widgets, sharing, aps, targets };
}

export function validateOpenMoIosConfig(config, env) {
  const caps = iosCapabilities(env);
  const { ios, extra, plugins } = config;
  const entries = new Map(plugins.map(entry => typeof entry === 'string' ? [entry, true] : entry));
  check(env.OPENMO_MOBILE === '1' && config.name === 'OpenMo' && config.scheme === 'openmo'
    && ios.bundleIdentifier === BUNDLE && config.updates?.enabled === false
    && extra.openmo?.origin === 'https://openmo.dev' && extra.openmo?.relay === 'https://relay.openmo.dev', 'Invalid iOS identity');
  check(config.version === env.OPENMO_MOBILE_VERSION && ios.buildNumber === env.OPENMO_MOBILE_BUILD, 'Wrong iOS version');
  check(!/com\.xd\.cindy|cindycn|cindy\.app/i.test(JSON.stringify(config)), 'Upstream iOS service or app identifier');
  check(ios.usesAppleSignIn === caps.apple && extra.openmo.appleSignIn === caps.apple
    && entries.has('expo-apple-authentication') === caps.apple, 'Apple login configuration mismatch');
  check(extra.openmo.push === caps.push && ios.entitlements?.['aps-environment'] === caps.aps
    && entries.get('expo-notifications')?.enableRemoteNotifications === caps.push
    && (caps.push || !ios.infoPlist?.UIBackgroundModes?.includes('remote-notification')), 'Push configuration mismatch');
  check(entries.has('./plugins/with-usage-widgets') === caps.widgets
    && entries.has('./plugins/with-communication-notifications') === caps.notificationExtensions
    && entries.has('./plugins/with-notification-content') === caps.notificationExtensions
    && entries.has('./plugins/with-incoming-share-files') === caps.sharing
    && entries.get('expo-sharing')?.ios?.enabled === caps.sharing, 'iOS extension configuration mismatch');
  return caps;
}

export function signingMode(env) {
  const mode = env.SIGNING_MODE || 'auto';
  check(['auto', 'release', 'unsigned-check'].includes(mode), 'Invalid signing mode');
  function complete(names) {
    const count = names.filter(key => env[key]?.trim()).length;
    check(count === 0 || count === names.length, 'Incomplete secret set for ' + names[0]);
    return count > 0;
  }
  const configured = complete(['OPENMO_IOS_TEAM_ID', 'OPENMO_IOS_CERT_P12_BASE64',
    'OPENMO_IOS_CERT_PASSWORD', 'OPENMO_IOS_PROVISIONING_PROFILES_JSON']);
  const signed = configured && mode !== 'unsigned-check';
  check(mode !== 'release' || signed, 'Distribution signing is required');
  if (env.UPLOAD_TESTFLIGHT === 'true') {
    check(signed && env.GITHUB_EVENT_NAME === 'workflow_dispatch', 'TestFlight requires a signed manual run');
    check(complete(['OPENMO_ASC_KEY_ID', 'OPENMO_ASC_ISSUER_ID', 'OPENMO_ASC_PRIVATE_KEY_P8_BASE64']), 'Missing upload credentials');
  }
  if (signed) check(/^[A-Z0-9]{10}$/.test(env.OPENMO_IOS_TEAM_ID), 'Invalid Apple team ID');
  return signed ? 'release' : 'unsigned-check';
}

export function decodeSecret(text) {
  const clean = typeof text === 'string' ? text.replace(/\s/g, '') : '';
  const data = Buffer.from(clean, 'base64');
  check(data.length > 0 && data.toString('base64') === clean, 'Invalid base64 signing material');
  return data;
}

export function parseProvisioningProfiles(rawJson, expectedBundleIds) {
  let profiles;
  try { profiles = JSON.parse(rawJson); } catch { throw new Error('Invalid provisioning profile JSON'); }
  check(profiles && typeof profiles === 'object' && !Array.isArray(profiles)
    && matchesSet(Object.keys(profiles), expectedBundleIds), 'Provisioning profiles must exactly match enabled targets');
  return Object.fromEntries(expectedBundleIds.map(id => [id, decodeSecret(profiles[id])]));
}

export function buildExportOptionsPlist({ method, teamId, profilesByBundleId, stripSwiftSymbols = true }) {
  check(['app-store-connect', 'ad-hoc'].includes(method) && /^[A-Z0-9]{10}$/.test(teamId)
    && profilesByBundleId?.[BUNDLE] && Object.entries(profilesByBundleId).every(([id, name]) =>
      (id === BUNDLE || id.startsWith(BUNDLE + '.')) && typeof name === 'string' && name.trim()),
  'Invalid export options');
  return plist.build({
    method, teamID: teamId, destination: 'export', signingStyle: 'manual',
    signingCertificate: 'Apple Distribution', provisioningProfiles: profilesByBundleId,
    manageAppVersionAndBuildNumber: false, stripSwiftSymbols, uploadSymbols: true,
  });
}

export function assertEntitlements(entitlements, { pushEnabled, communicationEnabled = false, appleSignInEnabled, aps = 'production', groups }) {
  check(entitlements['aps-environment'] === (pushEnabled ? aps : undefined), 'Wrong APNs entitlement');
  check(entitlements['com.apple.developer.usernotifications.communication'] === (communicationEnabled ? true : undefined),
    'Wrong communication notification entitlement');
  check(appleSignInEnabled ? matchesSet(entitlements[APPLE], ['Default']) : entitlements[APPLE] === undefined,
    'Wrong Apple login entitlement');
  if (groups) check(matchesSet(entitlements[GROUPS] ?? [], groups), 'Wrong App Groups');
}

export function assertProfile(profile, { id, team, certificate, pushEnabled = false, now = Date.now() }) {
  const rights = profile.Entitlements ?? {};
  check(UUID.test(profile.UUID) && typeof profile.Name === 'string' && profile.Name.trim().length > 0
    && !/[\u0000-\u001f\u007f]/.test(profile.Name) && profile.TeamIdentifier?.includes(team) && rights[TEAM] === team
    && rights['application-identifier'] === team + '.' + id && rights['get-task-allow'] !== true
    && !profile.ProvisionedDevices && !profile.ProvisionsAllDevices
    && new Date(profile.ExpirationDate).getTime() > now && profile.DeveloperCertificates?.some(certificate),
  'Wrong, expired or untrusted App Store profile for ' + id);
  if (pushEnabled) check(rights['aps-environment'] === 'production', 'App Store profile lacks production APNs for ' + id);
}

export function assertIpaMetadata({ infoPlistJson: info, entitlementsPlistJson: rights, expectedBundleId: id,
  expectedVersion, expectedBuild, expectedTeamId, pushEnabled, communicationEnabled, appleSignInEnabled, groups, aps }) {
  check(info.CFBundleIdentifier === id && info.CFBundleShortVersionString === expectedVersion
    && info.CFBundleVersion === String(expectedBuild), 'Wrong bundle identifier or version for ' + id);
  check(!/com\.xd\.cindy|cindycn|cindy\.app/i.test(JSON.stringify(info)), 'Unexpected upstream iOS metadata');
  if (id === BUNDLE) {
    const schemes = (info.CFBundleURLTypes ?? []).flatMap(rule => rule.CFBundleURLSchemes ?? []);
    check(info.CFBundleDisplayName === 'OpenMo' && schemes.includes('openmo')
      && schemes.every(value => ['openmo', BUNDLE, 'exp+openmo-mobile'].includes(value)), 'Wrong app display name or callback');
    check(pushEnabled || !info.UIBackgroundModes?.includes('remote-notification'), 'Unexpected background push mode');
  } else {
    check(info.NSExtension && info.CFBundleDisplayName === 'OpenMo', 'Unexpected app extension');
  }
  if (!expectedTeamId) return;
  check(rights?.[TEAM] === expectedTeamId && rights['application-identifier'] === expectedTeamId + '.' + id
    && rights['get-task-allow'] !== true, 'Wrong distribution signature for ' + id);
  assertEntitlements(rights, { pushEnabled, communicationEnabled, appleSignInEnabled, groups, aps });
}
