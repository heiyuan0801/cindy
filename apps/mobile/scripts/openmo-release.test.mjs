import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import {
  assertIpaMetadata, assertProfile, BUNDLE, buildExportOptionsPlist, iosCapabilities,
  parseProvisioningProfiles, signingMode, validateOpenMoIosConfig,
} from './lib/openmo-ios-release.mjs';
import { releasePlan, versionInputs } from './lib/openmo-mobile-release.mjs';

const require = createRequire(import.meta.url);
const plist = require('@expo/plist').default;
const team = 'ABCDEFGHIJ';
const version = '1.2.3';
const signing = {
  OPENMO_IOS_TEAM_ID: team, OPENMO_IOS_CERT_P12_BASE64: 'set',
  OPENMO_IOS_CERT_PASSWORD: 'set', OPENMO_IOS_PROVISIONING_PROFILES_JSON: 'set',
};

test('OpenMo iOS validates actual app config and callback', () => {
  const env = { OPENMO_MOBILE: '1', OPENMO_MOBILE_VERSION: version, OPENMO_MOBILE_BUILD: '42' };
  const previous = process.env;
  try {
    process.env = env;
    const config = require('../app.config.js')();
    assert.deepEqual(validateOpenMoIosConfig(config, env).targets, [BUNDLE]);
    for (const invalid of [
      { ...config, scheme: 'other' },
      { ...config, updates: { enabled: true } },
      { ...config, ios: { ...config.ios, bundleIdentifier: 'com.xd.cindycn' } },
      { ...config, plugins: [...config.plugins, './plugins/with-usage-widgets'] },
    ]) assert.throws(() => validateOpenMoIosConfig(invalid, env));
  } finally {
    process.env = previous;
  }
});

test('manual uploads require both signing and App Store Connect credentials', () => {
  assert.equal(signingMode({}), 'unsigned-check');
  assert.equal(signingMode(signing), 'release');
  assert.equal(signingMode({ ...signing, SIGNING_MODE: 'unsigned-check' }), 'unsigned-check');
  assert.throws(() => signingMode({ SIGNING_MODE: 'release' }));
  for (const key of Object.keys(signing)) assert.throws(() => signingMode({ ...signing, [key]: '' }));
  const upload = { ...signing, UPLOAD_TESTFLIGHT: 'true', GITHUB_EVENT_NAME: 'workflow_dispatch' };
  assert.throws(() => signingMode(upload));
  const ready = { ...upload, OPENMO_ASC_KEY_ID: 'set', OPENMO_ASC_ISSUER_ID: 'set', OPENMO_ASC_PRIVATE_KEY_P8_BASE64: 'set' };
  assert.equal(signingMode(ready), 'release');
  assert.throws(() => signingMode({ ...ready, GITHUB_EVENT_NAME: 'push' }));
  assert.throws(() => signingMode({ ...ready, SIGNING_MODE: 'unsigned-check' }));
});

test('basic APNs uses one target without requiring communication notifications', () => {
  const previous = process.env;
  try {
    process.env = { OPENMO_MOBILE: '1', OPENMO_MOBILE_VERSION: version, OPENMO_MOBILE_BUILD: '42', OPENMO_PUSH: '1' };
    const build = require('../app.config.js');
    const config = build();
    assert.deepEqual(validateOpenMoIosConfig(config, process.env).targets, [BUNDLE]);
    process.env.OPENMO_IOS_NOTIFICATION_EXTENSIONS = '1';
    assert.throws(() => validateOpenMoIosConfig(config, process.env));
    assert.equal(validateOpenMoIosConfig(build(), process.env).targets.length, 3);
    assert.throws(() => iosCapabilities({ OPENMO_IOS_NOTIFICATION_EXTENSIONS: '1' }));
  } finally {
    process.env = previous;
  }
});

test('provisioning matches precisely the enabled extension targets', () => {
  const { targets } = iosCapabilities({ OPENMO_PUSH: '1', OPENMO_IOS_NOTIFICATION_EXTENSIONS: '1',
    OPENMO_IOS_WIDGETS: '1', OPENMO_IOS_SHARE_EXTENSION: '1' });
  const { extensionBundleId } = require('../plugins/extension-identity.js');
  const identity = { ios: { bundleIdentifier: BUNDLE }, extra: { openmo: {} } };
  assert.deepEqual(targets, [BUNDLE, extensionBundleId(identity, 'CindyHomeWidgets'), BUNDLE + '.expo-sharing-extension',
    extensionBundleId(identity, 'CindyNotificationService'), extensionBundleId(identity, 'CindyNotificationContent')]);
  assert.equal(extensionBundleId({ ios: { bundleIdentifier: 'example' } }, 'CindyHomeWidgets'), 'example.CindyHomeWidgets');
  const raw = Object.fromEntries(targets.map(key => [key, Buffer.from(key).toString('base64')]));
  const result = parseProvisioningProfiles(JSON.stringify(raw), targets);
  for (const key of targets) assert.equal(result[key].toString(), key);
  assert.throws(() => parseProvisioningProfiles(JSON.stringify(raw), [BUNDLE]));
  assert.throws(() => parseProvisioningProfiles(JSON.stringify({ [BUNDLE]: raw[BUNDLE] }), targets));
  for (const value of ['{', 'null', '[]', JSON.stringify({ [BUNDLE]: 'XX!!' })]) {
    assert.throws(() => parseProvisioningProfiles(value, [BUNDLE]));
  }
});

test('export options preserve versions and escape profile names', () => {
  const profilesByBundleId = {
    [BUNDLE]: 'OpenMo A&B <store>',
    [BUNDLE + '.expo-sharing-extension']: 'OpenMo "Share" & Export',
  };
  for (const method of ['app-store-connect', 'ad-hoc']) {
    const options = plist.parse(buildExportOptionsPlist({ method, teamId: team, profilesByBundleId }));
    assert.deepEqual({ ...options.provisioningProfiles }, profilesByBundleId);
    assert.equal(options.teamID, team);
    assert.equal(options.signingStyle, 'manual');
    assert.equal(options.method, method);
    assert.equal(options.manageAppVersionAndBuildNumber, false);
    assert.equal(options.destination, 'export');
  }
  assert.throws(() => buildExportOptionsPlist({ method: 'development', teamId: team, profilesByBundleId }));
});

test('archive identity, profile expiry and signed entitlements are independently enforced', () => {
  const infoPlistJson = { CFBundleIdentifier: BUNDLE, CFBundleShortVersionString: version, CFBundleVersion: '42',
    CFBundleDisplayName: 'OpenMo', CFBundleURLTypes: [{ CFBundleURLSchemes: ['openmo', BUNDLE] }] };
  const rights = { 'com.apple.developer.team-identifier': team, 'application-identifier': team + '.' + BUNDLE,
    'aps-environment': 'production', 'com.apple.developer.applesignin': ['Default'], 'get-task-allow': false };
  const meta = { infoPlistJson, expectedBundleId: BUNDLE, expectedVersion: version, expectedBuild: 42,
    expectedTeamId: team, pushEnabled: true, appleSignInEnabled: true, entitlementsPlistJson: rights };
  assertIpaMetadata(meta);
  const extended = { ...rights, 'com.apple.developer.usernotifications.communication': true };
  assertIpaMetadata({ ...meta, communicationEnabled: true, entitlementsPlistJson: extended });
  assert.throws(() => assertIpaMetadata({ ...meta, entitlementsPlistJson: extended }));
  assert.throws(() => assertIpaMetadata({ ...meta, communicationEnabled: true }));
  for (const change of [{ expectedBuild: 41 }, { expectedTeamId: 'ANOTHER123' }, { appleSignInEnabled: false },
    { pushEnabled: false }, { entitlementsPlistJson: { ...rights, 'get-task-allow': true } },
    { infoPlistJson: { ...infoPlistJson, CFBundleURLTypes: [] } }]) {
    assert.throws(() => assertIpaMetadata({ ...meta, ...change }));
  }
  const profile = { UUID: '00000000-0000-0000-0000-000000000001', Name: 'OpenMo Release', TeamIdentifier: [team],
    Entitlements: rights, DeveloperCertificates: [1], ExpirationDate: new Date(2000) };
  const context = { id: BUNDLE, team, certificate: item => item === 1, now: 1000 };
  assertProfile(profile, context);
  for (const Name of [undefined, '', '   ', 'name\ninvalid']) assert.throws(() => assertProfile({ ...profile, Name }, context));
  assert.throws(() => assertProfile(profile, { ...context, now: 3000 }));
  assert.throws(() => assertProfile(profile, { ...context, certificate: () => false }));
  assert.throws(() => assertProfile({ ...profile, ProvisionedDevices: ['phone'] }, context));
});

test('both workflows use the same version parser and monotone run number by default', () => {
  const tag = { GITHUB_EVENT_NAME: 'push', GITHUB_REF_NAME: 'openmo-mobile-v1.2.3', GITHUB_RUN_NUMBER: '42' };
  assert.deepEqual(versionInputs(tag), { version, build: '42' });
  assert.deepEqual(versionInputs({ INPUT_VERSION: version, INPUT_BUILD: '57' }), { version, build: '57' });
  assert.throws(() => versionInputs({ ...tag, GITHUB_REF_NAME: 'v1.2.3' }));
  for (const build of ['-1', '0', '1.2', '2147483648', '42\nanything']) {
    assert.throws(() => versionInputs({ ...tag, INPUT_BUILD: build }));
  }
});

test('matches the shared tag and never replaces another platform or promotes test APKs', () => {
  const sha = 'a'.repeat(40);
  const inputs = { version, sha, platform: 'ios', signing: 'release', draft: 'true', digests: { 'one.ipa': 'abc' } };
  const release = { draft: true, target_commitish: sha, assets: [{ name: 'android.apk' }] };
  assert.deepEqual(releasePlan({ ...inputs, release }), { files: ['one.ipa'], publish: false });
  assert.throws(() => releasePlan({ ...inputs, tagSha: 'b'.repeat(40) }));
  assert.throws(() => releasePlan({ ...inputs, release: { ...release, target_commitish: 'other' } }));
  assert.throws(() => releasePlan({ ...inputs, signing: 'unsigned-check' }));
  assert.throws(() => releasePlan({ ...inputs, push: true }));
  assert.equal(releasePlan({ ...inputs, tagSha: sha, push: true, draft: 'false' }).publish, false);
  assert.throws(() => releasePlan({ ...inputs, draft: 'false', release: { ...release, assets: [{ name: 'android-test.apk' }] } }));
  const published = { draft: false, assets: [{ name: 'one.ipa', digest: 'sha256:abc', state: 'uploaded' }] };
  const retry = { ...inputs, draft: 'false', release: published, tagSha: sha };
  assert.deepEqual(releasePlan(retry).files, []);
  assert.throws(() => releasePlan({ ...retry, digests: { 'one.ipa': 'different' } }));
});
