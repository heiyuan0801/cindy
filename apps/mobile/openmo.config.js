const fs = require('node:fs');
const path = require('node:path');

function enabled(key) {
  const value = process.env[key] || '0';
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
    origin, relay: relay.origin,
    agentNet: enabled('OPENMO_AGENT_NET'),
    push: enabled('OPENMO_PUSH'),
    voice: enabled('OPENMO_VOICE'),
    remoteDesktop: enabled('OPENMO_REMOTE_DESKTOP'),
    chat: enabled('OPENMO_CHAT'),
  };
  const icon = '../desktop/assets/openmo/icon.png';
  const branded = value => JSON.parse(JSON.stringify(value).replaceAll('Cindy', 'OpenMo'));
  const plugins = base.plugins.filter(entry => {
    if (entry === './plugins/with-onnxruntime-pod-mirror') return false;
    if (entry === './plugins/with-remote-desktop-presentation') return openmo.remoteDesktop;
    if (entry === './plugins/with-communication-notifications' || entry === './plugins/with-notification-content') return openmo.push;
    return true;
  }).map(entry => {
    if (entry === 'expo-notifications') return [entry, { enableRemoteNotifications: openmo.push }];
    if (!Array.isArray(entry)) return entry;
    const [name, options] = entry;
    if (name === 'expo-splash-screen') {
      const splash = { image: icon, imageWidth: 128, backgroundColor: '#050505' };
      return [name, { ...splash, dark: splash }];
    }
    return [name, branded(options)];
  });
  return {
    ...base, version, name: 'OpenMo', slug: 'openmo-mobile', scheme: 'openmo', icon,
    locales: Object.fromEntries(Object.entries(base.locales).map(([locale, file]) =>
      [locale, branded(JSON.parse(fs.readFileSync(path.resolve(__dirname, file), 'utf8')))])),
    ios: {
      ...base.ios, bundleIdentifier: id, buildNumber: String(build),
      entitlements: openmo.push ? base.ios.entitlements : {},
    },
    android: {
      ...base.android, package: id, versionCode: build,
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
