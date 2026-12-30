import { execFile } from 'node:child_process';
import { constants } from 'node:fs';
import { access, lstat } from 'node:fs/promises';
import { posix as path } from 'node:path';
import { promisify } from 'node:util';
import { app } from 'electron';

import { OPENMO_MAC_BUNDLE_ID, OPENMO_MAC_SIGNING_REQUIREMENT } from './updateScriptMacOS';

const run = promisify(execFile);
const options = { timeout: 30_000, maxBuffer: 64 * 1024, encoding: 'utf8' as const };

export async function openMoMacCanAutoInstall(): Promise<boolean> {
  if (process.platform !== 'darwin' || !app.isPackaged) return false;
  try {
    if (!app.isInApplicationsFolder()) return false;
    const bundle = path.resolve(app.getAppPath(), '../../..');
    if (path.basename(bundle) !== 'OpenMo.app' || !(await lstat(bundle)).isDirectory()) return false;
    await access(path.dirname(bundle), constants.W_OK | constants.X_OK);
    const { stdout } = await run('/usr/bin/plutil', [
      '-extract', 'CFBundleIdentifier', 'raw', path.join(bundle, 'Contents/Info.plist'),
    ], options);
    if (stdout.trim() !== OPENMO_MAC_BUNDLE_ID) return false;
    const { stderr } = await run('/usr/bin/codesign', ['-dv', '--verbose=4', bundle], options);
    const team = /^TeamIdentifier=([A-Z0-9]{10})$/m.exec(stderr)?.[1];
    if (!team) return false;
    await run('/usr/bin/codesign', [
      '--verify', '--deep', '--strict', '-R',
      `=${OPENMO_MAC_SIGNING_REQUIREMENT} and certificate leaf[subject.OU] = "${team}"`,
      bundle,
    ], options);
    return true;
  } catch {
    return false;
  }
}
