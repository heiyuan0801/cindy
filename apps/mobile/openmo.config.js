const fs = require('node:fs');
const path = require('node:path');

function enabled(key, fallback = '0') {
  const value = process.env[key] || fallback;
  if (!['0', '1'].includes(value)) throw new Error('Invalid ' + key);
  return value === '1';
}

module.exports = function openMoConfig(base) {
  const id = 'dev.openmo.mobile';
  const origin = 'https://openmo.dev';
  const relay = new URL(process.env.OPENMO_RELAY_ORIGIN || 'https://relay.openmo.dev');
  if (relay.protocol !== 'https:' || relay.href !== relay.origin + '/' ||
      relay.hostname === 'openmo.dev' || relay.hostname.endsWith('.') ||
      /(^|\.)cindy\.(app|cn|com\.cn)$/.test(relay.hostname)) {
    throw new Error('OPENMO_RELAY_ORIGIN must be a dedicated HTTPS origin');
  }
  const version = process.env.OPENMO_MOBILE_VERSION || base.version;
  const build = Number(process.env.OPENMO_MOBILE_BUILD || '1');
  if (!/^\d+\.\d+\.\d+$/.test(version) || !Number.isSafeInteger(build) || build < 1 || build > 2100000000) {
    throw new Error('Invalid OpenMo mobile version or build number');
  }
  const openmo = {
    origin, relay: 'https://relay.openmo.dev',
    agentNet: enabled('OPENMO_AGENT_NET'),
    push: enabled('OPENMO_PUSH'),
    androidPushStream: process.env.EXPO_OS !== 'ios',
    voice: enabled('OPENMO_VOICE', '1'),
    remoteDesktop: enabled('OPENMO_REMOTE_DESKTOP', '1'),
    chat: false,
    appleSignIn: enabled('OPENMO_APPLE_SIGNIN'),
  };
  const widgets = enabled('OPENMO_IOS_WIDGETS');
  const sharing = enabled('OPENMO_IOS_SHARE_EXTENSION');
  const notificationExtensions = enabled('OPENMO_IOS_NOTIFICATION_EXTENSIONS');
  if (notificationExtensions && !openmo.push) throw new Error('OPENMO_IOS_NOTIFICATION_EXTENSIONS requires OPENMO_PUSH=1');
  const aps = process.env.OPENMO_IOS_APS_ENV || 'production';
  if (openmo.push && !['production', 'development'].includes(aps)) throw new Error('Invalid OPENMO_IOS_APS_ENV');
  const infoPlist = { ...base.ios.infoPlist };
  if (!openmo.push && Array.isArray(infoPlist.UIBackgroundModes)) {
    infoPlist.UIBackgroundModes = infoPlist.UIBackgroundModes.filter(mode => mode !== 'remote-notification');
    if (!infoPlist.UIBackgroundModes.length) delete infoPlist.UIBackgroundModes;
  }
  const icon = '../desktop/assets/openmo/icon.png';
  const branded = value => JSON.parse(JSON.stringify(value).replaceAll('Cindy', 'OpenMo'));
  const plugins = base.plugins.filter(plugin => {
    const entry = Array.isArray(plugin) ? plugin[0] : plugin;
    if (entry === './plugins/with-onnxruntime-pod-mirror') return false;
    if (entry === './plugins/with-app-icons') return false;
    if (entry === 'expo-apple-authentication') return openmo.appleSignIn;
    if (entry === './plugins/with-usage-widgets') return widgets;
    if (entry === './plugins/with-incoming-share-files' || entry === './plugins/with-incoming-share-feedback') return sharing;
    if (entry === './plugins/with-remote-desktop-presentation') return openmo.remoteDesktop;
    if (entry === './plugins/with-communication-notifications' || entry === './plugins/with-notification-content') return notificationExtensions;
    return true;
  }).map(entry => {
    if (entry === 'expo-notifications') return [entry, { enableRemoteNotifications: openmo.push }];
    if (!Array.isArray(entry)) return entry;
    const [name, options] = entry;
    if (name === 'expo-sharing') {
      return [name, { ...options, ios: sharing ? { ...options.ios, enabled: true, appGroupId: 'group.' + id } : { enabled: false } }];
    }
    if (name === 'expo-splash-screen') {
      const splash = { image: icon, imageWidth: 128, backgroundColor: '#050505' };
      return [name, { ...splash, dark: splash }];
    }
    return [name, branded(options)];
  });
  plugins.push(['./plugins/with-openmo-ios', { sharing, widgets }]);
  return {
    ...base, version, name: 'OpenMo', slug: 'openmo-mobile', scheme: 'openmo', icon,
    locales: Object.fromEntries(Object.entries(base.locales).map(([locale, file]) =>
      [locale, branded(JSON.parse(fs.readFileSync(path.resolve(__dirname, file), 'utf8')))])),
    ios: {
      ...base.ios, bundleIdentifier: id, buildNumber: String(build),
      usesAppleSignIn: openmo.appleSignIn,
      infoPlist: branded(infoPlist),
      entitlements: openmo.push ? { 'aps-environment': aps } : {},
    },
    android: {
      ...base.android, package: id, versionCode: build,
      blockedPermissions: [...new Set([...(base.android.blockedPermissions || []), 'android.permission.SYSTEM_ALERT_WINDOW'])],
      adaptiveIcon: { foregroundImage: icon, backgroundColor: '#050505' },
      ...(openmo.push && process.env.OPENMO_GOOGLE_SERVICES_FILE
        ? { googleServicesFile: process.env.OPENMO_GOOGLE_SERVICES_FILE } : {}),
    },
    web: { favicon: icon },
    updates: { enabled: false, checkAutomatically: 'NEVER' },
    plugins,
    extra: { router: {}, openmo },
  };
};
