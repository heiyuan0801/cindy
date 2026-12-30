#!/usr/bin/env node

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  DESKTOP_ROOT,
  PACKAGED_APP_NAME,
  createMacDMG,
  notarizeMacApp,
  signMacAppWithIdentity,
  submitMacArchive,
  verifyMacAppArch,
  writeMacEntitlements,
} from './lib.mjs';

function resolveDeveloperIdIdentity(teamId) {
  const explicit = process.env.APPLE_SIGN_IDENTITY?.trim();
  if (explicit) return explicit;
  const output = execFileSync('/usr/bin/security', ['find-identity', '-v', '-p', 'codesigning'], {
    encoding: 'utf8',
  });
  const escapedTeam = teamId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pattern = new RegExp(`"(Developer ID Application: .+ \\(${escapedTeam}\\))"`);
  const match = pattern.exec(output);
  if (!match) {
    throw new Error(`No Developer ID Application identity found for team ${teamId}`);
  }
  return match[1];
}

function main() {
  if (process.platform !== 'darwin') {
    throw new Error('OpenMo macOS release signing requires macOS');
  }
  const [version, arch = process.arch, outDirArg] = process.argv.slice(2);
  if (
    !['arm64', 'x64'].includes(arch) ||
    !/^(0|[1-9]\d{0,7})\.(0|[1-9]\d{0,7})\.(0|[1-9]\d{0,7})$/.test(version ?? '') ||
    version === '0.0.0'
  ) {
    throw new Error('Usage: node apps/desktop/scripts/ci/openmo-sign-mac.mjs X.Y.Z [arm64|x64] [outDir]');
  }
  const appleId = process.env.APPLE_ID?.trim();
  const applePassword = process.env.APPLE_APP_SPECIFIC_PASSWORD?.trim();
  const teamId = process.env.APPLE_TEAM_ID?.trim();
  if (!appleId || !applePassword || !teamId) {
    throw new Error('APPLE_ID, APPLE_APP_SPECIFIC_PASSWORD, and APPLE_TEAM_ID are required');
  }
  const signIdentity = resolveDeveloperIdIdentity(teamId);
  const identity = { signIdentity, appleId, applePassword, teamId };
  const bundle = path.join(
    DESKTOP_ROOT,
    'out',
    `${PACKAGED_APP_NAME}-darwin-${arch}`,
    `${PACKAGED_APP_NAME}.app`,
  );
  if (!fs.existsSync(bundle)) {
    throw new Error(`Packaged bundle not found: ${bundle}`);
  }

  const outDir = outDirArg ? path.resolve(outDirArg) : path.join(DESKTOP_ROOT, 'out');
  fs.mkdirSync(outDir, { recursive: true });

  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openmo-mac-sign-'));
  try {
    const helperEntitlements = path.join(workDir, 'helper.entitlements');
    const mainEntitlements = path.join(workDir, 'main.entitlements');
    writeMacEntitlements(helperEntitlements);
    writeMacEntitlements(mainEntitlements, { appleEvents: true });

    signMacAppWithIdentity(bundle, helperEntitlements, mainEntitlements, identity, { arch });
    notarizeMacApp(bundle, identity);
    verifyMacAppArch(bundle, arch);

    const releaseZipInOut = path.join(DESKTOP_ROOT, 'out', `OpenMo-${version}-darwin-${arch}.zip`);
    fs.rmSync(releaseZipInOut, { force: true });
    execFileSync(
      process.execPath,
      [path.join(DESKTOP_ROOT, 'scripts', 'prepare-openmo-release.mjs'), version, arch],
      { stdio: 'inherit' },
    );

    const targetZip = path.join(outDir, path.basename(releaseZipInOut));
    if (path.resolve(releaseZipInOut) !== path.resolve(targetZip)) {
      fs.copyFileSync(releaseZipInOut, targetZip);
    }

    const dmgPath = path.join(outDir, `OpenMo-${version}-darwin-${arch}.dmg`);
    createMacDMG(bundle, dmgPath, `OpenMo ${version}`, identity);
    submitMacArchive(dmgPath, identity);
    execFileSync('/usr/bin/xcrun', ['stapler', 'staple', dmgPath], { stdio: 'inherit' });
    execFileSync('/usr/bin/xcrun', ['stapler', 'validate', dmgPath], { stdio: 'inherit' });
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
}

main();
