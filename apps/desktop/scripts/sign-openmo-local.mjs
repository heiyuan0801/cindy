import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { adhocSignMacApp, DESKTOP_ROOT, PACKAGED_APP_NAME, writeMacEntitlements } from './ci/lib.mjs';

if (process.platform !== 'darwin') throw new Error('Local signing requires macOS');
const bundle = join(DESKTOP_ROOT, 'out', `${PACKAGED_APP_NAME}-darwin-${process.arch}`, `${PACKAGED_APP_NAME}.app`);
const work = mkdtempSync(join(tmpdir(), 'openmo-sign-'));
try {
  const helper = join(work, 'helper.entitlements');
  const main = join(work, 'main.entitlements');
  writeMacEntitlements(helper);
  writeMacEntitlements(main, { appleEvents: true });
  adhocSignMacApp(bundle, helper, main, process.arch);
} finally {
  rmSync(work, { recursive: true });
}
