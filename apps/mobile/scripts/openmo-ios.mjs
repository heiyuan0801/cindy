import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { prepareOpenMoPods } from './lib/openmo-ios-pods.mjs';
import {
  assertEntitlements, assertIpaMetadata, assertProfile, BUNDLE, buildExportOptionsPlist, check,
  parseProvisioningProfiles, signingMode, validateOpenMoIosConfig,
} from './lib/openmo-ios-release.mjs';

const require = createRequire(import.meta.url);
const plist = require('@expo/plist').default;
const env = process.env;
const work = env.IOS_WORK;
const mode = process.argv[2];
const config = require('../app.config.js')();
const caps = validateOpenMoIosConfig(config, env);
const version = config.version;
const build = config.ios.buildNumber;
const command = (bin, args) => {
  const result = spawnSync(bin, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  check(result.status === 0, 'Unable to read iOS signing information with ' + bin);
  return result.stdout;
};
const unquote = s => String(s ?? '').replace(/^"|"$/g, '');
const loadPlist = path => JSON.parse(command('plutil', ['-convert', 'json', '-o', '-', path]));

function signingTargets(keychain, team) {
  const ids = command('security', ['find-identity', '-v', '-p', 'codesigning', keychain]);
  const identities = [...ids.matchAll(/\b([A-Fa-f0-9]{40}) "Apple Distribution: [^"]+ \(([A-Z0-9]{10})\)"/g)]
    .filter(match => match[2] === team);
  check(identities.length === 1, 'Expected one matching Apple Distribution identity in the temporary keychain');
  const fingerprint = identities[0][1].toUpperCase();
  const profiles = parseProvisioningProfiles(env.OPENMO_IOS_PROVISIONING_PROFILES_JSON, caps.targets);
  const targets = {};
  const folder = join(homedir(), 'Library/Developer/Xcode/UserData/Provisioning Profiles');
  mkdirSync(folder, { recursive: true });
  for (const [id, bytes] of Object.entries(profiles)) {
    const file = join(work, id + '.mobileprovision');
    writeFileSync(file, bytes, { mode: 0o600, flag: 'wx' });
    const profile = plist.parse(command('security', ['cms', '-D', '-i', file]));
    assertProfile(profile, { id, team, pushEnabled: capabilityOptions(id).pushEnabled, certificate: der =>
      createHash('sha1').update(der).digest('hex').toUpperCase() === fingerprint });
    const uuid = profile.UUID;
    const installed = join(folder, uuid + '.mobileprovision');
    check(!existsSync(installed), 'Provisioning profile already installed on runner');
    appendFileSync(join(work, 'installed-profiles'), installed + '\n', { mode: 0o600 });
    writeFileSync(installed, bytes, { flag: 'wx', mode: 0o600 });
    targets[id] = { uuid, name: profile.Name };
  }
  writeFileSync(join(work, 'ExportOptions.plist'), buildExportOptionsPlist({
    method: 'app-store-connect', teamId: team,
    profilesByBundleId: Object.fromEntries(Object.entries(targets).map(([id, profile]) => [id, profile.uuid])),
  }), { mode: 0o600 });
  return targets;
}

function capabilityOptions(id) {
  const main = id === BUNDLE;
  const shared = main ? caps.widgets || caps.sharing
    : id === BUNDLE + '.OpenMoHomeWidgets' || id === BUNDLE + '.expo-sharing-extension';
  return { pushEnabled: main && caps.push, communicationEnabled: main && caps.notificationExtensions,
    appleSignInEnabled: main && caps.apple, aps: caps.aps,
    groups: shared ? ['group.' + BUNDLE] : [] };
}

function checkTargets(ids) {
  check(ids.length === caps.targets.length && caps.targets.every(id => ids.includes(id)),
    'Unexpected or missing native iOS target');
}

function configure() {
  const signed = env.IOS_SIGNING === 'release';
  const team = env.OPENMO_IOS_TEAM_ID;
  const projectPath = 'ios/OpenMo.xcodeproj/project.pbxproj';
  const project = require('xcode').project(projectPath);
  project.parseSync();
  const targets = [];
  for (const [key, target] of Object.entries(project.pbxNativeTargetSection())) {
    if (key.endsWith('_comment')) continue;
    const configs = project.pbxXCConfigurationList()[target.buildConfigurationList].buildConfigurations;
    const release = configs.map(item => project.pbxXCBuildConfigurationSection()[item.value])
      .find(cfg => unquote(cfg.name) === 'Release');
    check(release, 'Missing Release configuration');
    const settings = release.buildSettings;
    const id = unquote(settings.PRODUCT_BUNDLE_IDENTIFIER);
    const sourcePath = name => {
      const path = resolve('ios', unquote(settings[name]).replace(/^\$\((SRCROOT|PROJECT_DIR)\)\//, ''));
      check(path.startsWith(resolve('ios') + '/'), 'Invalid iOS file location');
      return path;
    };
    const info = loadPlist(sourcePath('INFOPLIST_FILE'));
    check(!/com\.xd\.cindy|cindycn|cindy\.app/i.test(JSON.stringify(info)), 'Unexpected iOS app identity');
    if (id === BUNDLE) {
      check(info.CFBundleURLTypes?.some(item => item.CFBundleURLSchemes.includes('openmo')), 'Missing login callback');
      check(loadPlist('ios/OpenMo/Supporting/Expo.plist').EXUpdatesEnabled === false, 'Unexpected OTA settings');
    }
    const rights = settings.CODE_SIGN_ENTITLEMENTS ? loadPlist(sourcePath('CODE_SIGN_ENTITLEMENTS')) : {};
    assertEntitlements(rights, capabilityOptions(id));
    targets.push({ id, settings });
  }
  checkTargets(targets.map(target => target.id));
  if (!signed) return;
  const profiles = signingTargets(join(work, 'signing.keychain-db'), team);
  for (const { id, settings } of targets) {
    for (const key in settings) {
      if (/^(CODE_SIGN_IDENTITY|PROVISIONING_PROFILE(?:_SPECIFIER)?|DEVELOPMENT_TEAM)(?:\[|$)/.test(unquote(key))) delete settings[key];
    }
    Object.assign(settings, {
      DEVELOPMENT_TEAM: team, CODE_SIGN_STYLE: 'Manual', CODE_SIGN_IDENTITY: '"Apple Distribution"',
      PROVISIONING_PROFILE: JSON.stringify(profiles[id].uuid),
      PROVISIONING_PROFILE_SPECIFIER: JSON.stringify(profiles[id].name),
    });
  }
  writeFileSync(projectPath, project.writeSync());
}

function verify(path) {
  const apps = readdirSync(path).filter(name => name.endsWith('.app'));
  check(apps.length === 1, 'Expected one iOS application');
  const root = join(path, apps[0]);
  const extensions = join(root, 'PlugIns');
  const bundles = [root];
  if (existsSync(extensions)) {
    for (const name of readdirSync(extensions)) if (name.endsWith('.appex')) bundles.push(join(extensions, name));
  }
  checkTargets(bundles.map(bundle => {
    const info = loadPlist(join(bundle, 'Info.plist'));
    const id = info.CFBundleIdentifier;
    check((id === BUNDLE) === (bundle === root), 'Incorrect target layout');
    const signed = mode === 'verify-ipa';
    let rights;
    if (signed) {
      command('codesign', ['--verify', '--deep', '--strict', bundle]);
      rights = plist.parse(command('codesign', ['--display', '--entitlements', ':-', bundle]));
      check(env.OPENMO_IOS_TEAM_ID, 'Missing signing team');
    }
    assertIpaMetadata({ infoPlistJson: info, entitlementsPlistJson: rights, expectedBundleId: id,
      expectedBuild: build, expectedVersion: version, expectedTeamId: signed ? env.OPENMO_IOS_TEAM_ID : null,
      ...capabilityOptions(id) });
    return id;
  }));
  check(loadPlist(join(root, 'Expo.plist')).EXUpdatesEnabled === false, 'Unexpected OTA settings');
}

switch (mode) {
  case 'plan': {
    const signing = signingMode(env);
    if (signing === 'release') {
      check(!caps.push || caps.aps === 'production', 'App Store builds require production APNs');
      parseProvisioningProfiles(env.OPENMO_IOS_PROVISIONING_PROFILES_JSON, caps.targets);
    }
    appendFileSync(env.GITHUB_OUTPUT, 'signing=' + signing + '\n');
    break;
  }
  case 'prepare-pods': prepareOpenMoPods(process.cwd()); break;
  case 'configure': configure(); break;
  case 'verify-archive':
  case 'verify-ipa': verify(process.argv[3]); break;
  default: throw new Error('Unknown iOS release step');
}
