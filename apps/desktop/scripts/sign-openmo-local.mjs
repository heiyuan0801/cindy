import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { adhocSignMacApp, DESKTOP_ROOT, PACKAGED_APP_NAME, signMacAppWithIdentity, verifyMacAppArch, writeMacEntitlements } from './ci/lib.mjs';
import { developerIdRequirement, localDeveloperIdentity, verifyOpenMoSignatures } from './openmo-signing.mjs';

if (process.platform !== 'darwin') throw new Error('Local signing requires macOS');
const args = process.argv.slice(2);
const developerId = args.includes('--developer-id');
const positional = args.filter(arg => arg !== '--developer-id');
if (positional.length > 1) throw new Error('Usage: sign-openmo-local.mjs [arm64|x64] [--developer-id]');
const arch = positional[0] || process.arch;
if (!['arm64', 'x64'].includes(arch)) throw new Error(`Unsupported macOS arch: ${arch}`);
const bundle = join(DESKTOP_ROOT, 'out', `${PACKAGED_APP_NAME}-darwin-${arch}`, `${PACKAGED_APP_NAME}.app`);
const work = mkdtempSync(join(tmpdir(), 'openmo-sign-'));
try {
  const helper = join(work, 'helper.entitlements');
  const main = join(work, 'main.entitlements');
  writeMacEntitlements(helper);
  writeMacEntitlements(main, { appleEvents: true });
  if (developerId) {
    const available = execFileSync('/usr/bin/security', ['find-identity', '-v', '-p', 'codesigning'], { encoding: 'utf8' });
    const identity = localDeveloperIdentity(available, process.env.APPLE_TEAM_ID?.trim());
    verifyMacAppArch(bundle, arch);
    signMacAppWithIdentity(bundle, helper, main, identity, { arch });
    const requirement = developerIdRequirement(identity.teamId, 'dev.openmo.desktop');
    execFileSync('/usr/bin/codesign', ['--verify', '--strict', '-R', requirement, bundle]);
    verifyOpenMoSignatures(join(bundle, 'Contents'));
    console.log('OpenMo local Developer ID signature verified');
  } else {
    adhocSignMacApp(bundle, helper, main, arch);
  }
} finally {
  rmSync(work, { recursive: true });
}
