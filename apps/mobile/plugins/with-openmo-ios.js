const { withEntitlementsPlist, withRunOnce } = require('@expo/config-plugins');
const { withAndroidShareScheme } = require('./with-incoming-share-files');

module.exports = function withOpenMoIos(config, { sharing, widgets }) {
  if (!sharing) config = withAndroidShareScheme(config);
  if (!config.ios.usesAppleSignIn) {
    config = withRunOnce(config, { name: 'expo-apple-authentication', plugin: current => current });
  }
  if (!widgets && !sharing) return config;
  return withEntitlementsPlist(config, mod => {
    const key = 'com.apple.security.application-groups';
    mod.modResults[key] = [...new Set([...(mod.modResults[key] ?? []), 'group.' + config.ios.bundleIdentifier])];
    return mod;
  });
};
