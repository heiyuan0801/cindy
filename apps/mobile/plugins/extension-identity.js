function extensionBundleId(config, target) {
  const suffix = config.extra?.openmo ? target.replace(/^Cindy/, 'OpenMo') : target;
  return config.ios.bundleIdentifier + '.' + suffix;
}

function extensionDisplayName(config) {
  return config?.extra?.openmo ? 'OpenMo' : 'Cindy';
}

module.exports = { extensionBundleId, extensionDisplayName };
