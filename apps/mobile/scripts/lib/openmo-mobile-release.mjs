import { normalizeAndroidCertificateSha256, readAndroidCertificateSha256FromPemOutput } from './android-local.mjs';

export const tagPrefix = 'openmo-mobile-v';

export function verifyOpenMoApkSigner(output, expected) {
  if (output.match(/-----BEGIN CERTIFICATE-----/g)?.length !== 1) {
    throw new Error('Expected exactly one APK signing certificate');
  }
  const actual = readAndroidCertificateSha256FromPemOutput(output, 'OpenMo APK');
  if (actual !== normalizeAndroidCertificateSha256(expected)) {
    throw new Error('APK signer does not match the OpenMo release keystore');
  }
  for (const scheme of ['v1', 'v2', 'v3']) {
    const line = new RegExp('^Verified using ' + scheme + ' scheme [^\\r\\n]*: true\\r?$', 'm');
    if (!line.test(output)) throw new Error('OpenMo APK failed ' + scheme + ' signature verification');
  }
}

export function versionInputs(env) {
  const pushed = env.GITHUB_EVENT_NAME === 'push';
  if (pushed && !env.GITHUB_REF_NAME?.startsWith(tagPrefix)) throw new Error('Invalid mobile tag');
  const version = pushed ? env.GITHUB_REF_NAME.slice(tagPrefix.length) : env.INPUT_VERSION;
  const build = env.INPUT_BUILD || env.GITHUB_RUN_NUMBER;
  if (!/^\d+\.\d+\.\d+$/.test(version) || !/^[1-9]\d{0,9}$/.test(build) || Number(build) > 2100000000) {
    throw new Error('Expected X.Y.Z and a positive mobile build number up to 2100000000');
  }
  return { version, build };
}

export function releasePlan({ version, platform, signing, draft, sha, tagSha, push, release, digests }) {
  if (!/^\d+\.\d+\.\d+$/.test(version) || !/^[a-f0-9]{40}$/.test(sha)
    || !['ios', 'android'].includes(platform)
    || (signing !== 'release' && !(platform === 'android' && signing === 'test'))) {
    throw new Error('Invalid mobile release inputs');
  }
  if (tagSha && tagSha !== sha || push && !tagSha) throw new Error('Version tag does not point to this commit');
  if (release && (release.draft ? release.target_commitish !== sha : tagSha !== sha)) {
    throw new Error('Existing release targets another commit');
  }
  const publish = !push && draft === 'false' && signing === 'release';
  if (release && !release.draft && !publish) throw new Error('Cannot add draft assets to a public release');
  const assets = release?.assets ?? [];
  if (publish && assets.some(item => item.name.endsWith('-test.apk'))) {
    throw new Error('A release containing a test APK cannot be published');
  }
  if (platform === 'android' && assets.some(item => item.name.endsWith('.apk') && !Object.hasOwn(digests, item.name))) {
    throw new Error('An APK with a different signing mode already exists');
  }
  const files = [];
  for (const [name, hash] of Object.entries(digests)) {
    const prior = assets.find(item => item.name === name);
    if (prior?.digest === 'sha256:' + hash && prior.state === 'uploaded') continue;
    if (prior && !release.draft) throw new Error('Refusing to overwrite a published artifact');
    files.push(name);
  }
  return { files, publish };
}
