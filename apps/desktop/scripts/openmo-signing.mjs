import { execFileSync, spawnSync } from 'node:child_process';
import { lstatSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

function applicationIdentities(output) {
  return output.split('\n').flatMap(line => {
    const match = /^\s*\d+\)\s+([A-Fa-f0-9]{40})\s+"Developer ID Application: .+ \(([A-Z0-9]{10})\)"\s*$/.exec(line);
    return match ? [{ signIdentity: match[1], teamId: match[2] }] : [];
  });
}

export function developerIdentities(output) {
  return applicationIdentities(output).length;
}

export function localDeveloperIdentity(output, teamId) {
  const candidates = applicationIdentities(output).filter(item => !teamId || item.teamId === teamId);
  if (candidates.length !== 1) {
    throw new Error('Expected one matching Developer ID Application identity. Check Keychain and APPLE_TEAM_ID.');
  }
  return candidates[0];
}

export function signingTeam(output) {
  const team = /^TeamIdentifier=([A-Z0-9]{10})$/m.exec(output)?.[1];
  if (!team || !/^CodeDirectory .*flags=0x[0-9a-f]+\([^)]*\bruntime\b/m.test(output)) {
    throw new Error('A team signature and hardened runtime are required');
  }
  return team;
}

export function developerIdRequirement(team, identifier) {
  if (!/^[A-Z0-9]{10}$/.test(team)) throw new Error('Invalid signing team');
  if (identifier && !/^[a-z0-9.-]+$/.test(identifier)) throw new Error('Invalid bundle identifier');
  return '=anchor apple generic and certificate 1[field.1.2.840.113635.100.6.2.6] exists' +
    ' and certificate leaf[field.1.2.840.113635.100.6.1.13] exists' +
    ' and certificate leaf[subject.OU] = "' + team + '"' +
    (identifier ? ' and identifier "' + identifier + '"' : '');
}

export function requiredSignedComponents(architectures, hasActivity) {
  const files = [
    ['Resources/tools/remote-desktop/cindy-macos-desktop-input'],
    ['Resources/tools/remote-desktop/cindy-macos-remote-credentials'],
    ['PlugIns/CindyDesktopWidgets.appex', 'dev.openmo.desktop.desktop-widgets'],
  ];
  if (architectures.trim() !== 'x86_64' || hasActivity) {
    files.push(['PlugIns/CindyAgentActivity.appex', 'dev.openmo.desktop.agent-activity']);
  }
  return files;
}

export function verifyOpenMoSignatures(contents) {
  const readTeam = file => {
    const result = spawnSync('/usr/bin/codesign', ['-dv', '--verbose=4', file], { encoding: 'utf8' });
    if (result.status !== 0) throw new Error('Unable to inspect signature: ' + file);
    return signingTeam(result.stderr);
  };
  const team = readTeam(join(contents, '..'));
  const architectures = execFileSync('/usr/bin/lipo', ['-archs', join(contents, 'MacOS/OpenMo')], { encoding: 'utf8' });
  const activity = lstatSync(join(contents, 'PlugIns/CindyAgentActivity.appex'), { throwIfNoEntry: false });
  const files = requiredSignedComponents(architectures, Boolean(activity));
  for (const [relative, identifier] of files) {
    const file = join(contents, relative);
    if (readTeam(file) !== team) throw new Error('Unexpected signing team: ' + relative);
    const requirement = developerIdRequirement(team, identifier);
    execFileSync('/usr/bin/codesign', ['--verify', '--strict', '-R', requirement, file]);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  if (process.platform !== 'darwin') throw new Error('Requires macOS');
  const count = developerIdentities(execFileSync('/usr/bin/security', ['find-identity', '-v', '-p', 'codesigning'], { encoding: 'utf8' }));
  const tools = ['notarytool', 'stapler'].filter(tool => spawnSync('/usr/bin/xcrun', ['--find', tool]).status === 0);
  console.log('Developer ID Application identities:', count);
  console.log('Available notarization tools:', tools.join(', ') || 'none');
  if (!count || tools.length !== 2) process.exitCode = 1;
}
