import { describe, expect, it } from 'vitest';
import { execFileSync, execFile, spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  buildMacOSUpdateScript,
  escapeEre,
  DEFAULT_MAC_UPDATE_SCRIPT_TIMINGS,
  type MacUpdateScriptParams,
} from '../updateScriptMacOS';
import { MACOS_UPDATE_RELAUNCH_ARG } from '../updateRelaunchSafety';

const isDarwin = process.platform === 'darwin';

const openMoRelease = { version: '1.2.3', arch: 'arm64', sha256: 'a'.repeat(64) };

function makeParams(overrides: Partial<MacUpdateScriptParams> = {}): MacUpdateScriptParams {
  return {
    pid: 12345,
    appPath: '/Applications/xdt-maker.app',
    appName: 'xdt-maker',
    extractDir: '/tmp/xdt-maker-update-1',
    zipPath: '/tmp/xdt-maker-0.0.0-arm64.zip',
    lockFilePath: '/tmp/xdt-update.lock',
    scriptPath: '/tmp/xdt-maker-update-1.sh',
    logPath: '/tmp/cindy-update.log',
    ...overrides,
  };
}

describe('escapeEre', () => {
  it('escapes ERE metacharacters so bundle paths match literally', () => {
    expect(escapeEre('/Applications/xdt-maker.app/')).toBe('/Applications/xdt-maker\\.app/');
    expect(escapeEre('/tmp/fake (2).app/')).toBe('/tmp/fake \\(2\\)\\.app/');
    expect(escapeEre('a[b]c+d^e$f|g*h?i{j}k\\l')).toBe(
      'a\\[b\\]c\\+d\\^e\\$f\\|g\\*h\\?i\\{j\\}k\\\\l',
    );
  });

  it('leaves plain paths untouched', () => {
    expect(escapeEre('/Applications/plain/')).toBe('/Applications/plain/');
  });
});

describe('OpenMo update requirements', () => {
  const build = (release = openMoRelease, changes: Partial<MacUpdateScriptParams> = {}) => buildMacOSUpdateScript(makeParams({
    appName: 'OpenMo', appPath: '/Applications/OpenMo.app', openMoRelease: release,
    logPath: '/tmp/OpenMo/logs/cindy-update.log', lockFilePath: '/tmp/OpenMo/updates/.updating',
    zipPath: `/tmp/OpenMo/updates/OpenMo-${release.version}-darwin-${release.arch}.zip`,
    ...changes,
  }));

  it('stops malformed release parameters before generating an installer', () => {
    for (const change of [{ version: '1.0.1\n' }, { version: '1.0.1-beta.2' }, { arch: 'unknown' }, { sha256: 'f'.repeat(63) }]) {
      expect(() => build({ ...openMoRelease, ...change })).toThrow('Invalid OpenMo release');
    }
    expect(() => buildMacOSUpdateScript(makeParams({ openMoRelease }))).toThrow('Invalid OpenMo release');
    for (const zipPath of ['/tmp/other.zip', '/tmp/OpenMo/updates/../other.zip', '/tmp/OpenMo/updates/OpenMo-2.0.0-darwin-arm64.zip']) {
      expect(() => build(openMoRelease, { zipPath })).toThrow('Invalid OpenMo release');
    }
    expect(() => build(openMoRelease, { lockFilePath: '/tmp/another/updates/.updating' })).toThrow('Invalid OpenMo release');
  });

  it('validates the installed app and candidate before a swap without an unsigned fallback', () => {
    const script = build();
    expect(script).not.toContain('signature check skipped');
    expect(script).not.toContain('xattr -cr');
    expect(script.indexOf('reject_update digest')).toBeLessThan(script.indexOf('/usr/bin/ditto -x'));
    expect(script.indexOf('reject_update policy')).toBeLessThan(script.indexOf('Staging new app'));
    expect(script).toContain('--verify --deep --strict -R "$SIGNED_BY" "/Applications/OpenMo.app"');
    expect(script).toContain('--verify --deep --strict -R "$SIGNED_BY" "$NEW_APP"');
    expect(script).toContain('dev.openmo.desktop');
    expect(script).toContain('/usr/bin/lipo -archs "$NEW_APP/Contents/MacOS/OpenMo"');
    expect(script).toContain('(^|[[:space:]])arm64([[:space:]]|$)');
    expect(build({ ...openMoRelease, arch: 'x64' })).toContain('(^|[[:space:]])x86_64([[:space:]]|$)');
  });

  it.runIf(isDarwin)('validates the archive and metadata in isolation without invoking the installer', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'openmo-verify-'));
    const stage = path.join(root, 'stage');
    const contents = path.join(stage, 'OpenMo.app', 'Contents');
    const fixture = path.join(root, 'fixture.zip');
    let seq = 0;
    try {
      fs.mkdirSync(contents, { recursive: true });
      const verify = (options: { hash?: string; version?: string; team?: string; arch?: string; invalid?: boolean; symlink?: boolean } = {}) => {
        const extractDir = path.join(root, 'extract-' + seq++);
        const sha256 = options.hash ?? createHash('sha256').update(fs.readFileSync(fixture)).digest('hex');
        const version = options.version ?? openMoRelease.version;
        const profile = path.join(root, 'profile-' + seq);
        const zipPath = path.join(profile, 'updates', `OpenMo-${version}-darwin-arm64.zip`);
        fs.mkdirSync(path.dirname(zipPath), { recursive: true });
        fs.mkdirSync(path.join(profile, 'logs'));
        if (options.symlink) fs.symlinkSync(fixture, zipPath);
        else fs.copyFileSync(fixture, zipPath);
        const script = buildMacOSUpdateScript(makeParams({
          appName: 'OpenMo', appPath: path.join(root, 'Installed/OpenMo.app'),
          logPath: path.join(profile, 'logs', 'verify.log'), zipPath, extractDir,
          lockFilePath: path.join(profile, 'updates', '.updating'),
          openMoRelease: { ...openMoRelease, sha256, version },
        }));
        expect(spawnSync('/bin/bash', ['-n'], { input: script }).status).toBe(0);
        const checks = script.slice(script.indexOf('PATH=/usr/bin:'), script.indexOf('|| reject_update policy') + '|| reject_update policy'.length);
        expect(checks.replace(`/bin/rm -f "${zipPath}"`, '')).not.toMatch(/\b(?:mv|open|rm|kill) /);
        const result = spawnSync('/bin/bash', ['-c', [
          'keep_old_app() { exit 1; }',
          `mock_archs() { echo "${options.arch ?? 'arm64'}"; }`,
          'mock_sign() {',
          `  if [ "$1" = -dv ]; then echo "TeamIdentifier=${options.team ?? 'TEAMAAAAAA'}" >&2; return; fi`,
          '  [[ "$5" == *\'certificate leaf[subject.OU] = "TEAMAAAAAA"\'* ]] || return 1',
          options.invalid ? '  [[ "$6" != "$NEW_APP" ]]' : '  return 0',
          '}',
          checks.replaceAll('/usr/bin/lipo ', 'mock_archs ').replaceAll('/usr/bin/codesign ', 'mock_sign ')
            .replace('/usr/sbin/spctl ', 'true '),
        ].join('\n')]);
        expect(fs.existsSync(fixture)).toBe(true);
        expect(fs.existsSync(zipPath)).toBe(result.status === 0 || !!options.symlink);
        return result.status;
      };
      fs.writeFileSync(path.join(contents, 'Info.plist'), JSON.stringify({
        CFBundleIdentifier: 'dev.openmo.desktop', CFBundleShortVersionString: '1.2.3',
        CFBundleVersion: '1.2.3', CFBundleExecutable: 'OpenMo',
      }));
      execFileSync('/usr/bin/ditto', ['-c', '-k', stage, fixture]);
      expect(verify()).toBe(0);
      expect(verify({ symlink: true })).toBe(1);
      expect(verify({ hash: '0'.repeat(64) })).toBe(1);
      expect(verify({ version: '1.2.4' })).toBe(1);
      expect(verify({ arch: 'x86_64 arm64' })).toBe(0);
      expect(verify({ arch: 'arm64 x86_64' })).toBe(0);
      expect(verify({ arch: 'x86_64 arm64e' })).toBe(1);
      expect(verify({ arch: 'x86_64' })).toBe(1);
      expect(verify({ team: 'not set' })).toBe(1);
      expect(verify({ team: 'TEAMBBBBBB' })).toBe(1);
      expect(verify({ invalid: true })).toBe(1);
      fs.mkdirSync(path.join(stage, '.other.app'));
      execFileSync('/usr/bin/ditto', ['-c', '-k', stage, fixture]);
      expect(verify()).toBe(1);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  }, 20_000);
});

describe('buildMacOSUpdateScript structure', () => {
  const script = buildMacOSUpdateScript(makeParams());

  it('uses ERE-escaped patterns for every pgrep call site', () => {
    const pgrepLines = script.split('\n').filter((l) => l.includes('pgrep -f'));
    expect(pgrepLines.length).toBeGreaterThanOrEqual(4);
    for (const line of pgrepLines) {
      expect(line).toContain('xdt-maker\\.app');
      expect(line).not.toMatch(/pgrep -f "[^"]*[^\\]\.app/);
    }
  });

  it('clear-out matches the whole bundle, verification only the main binary', () => {
    const clearOut = script.slice(0, script.indexOf('Setting old app aside'));
    const verify = script.slice(script.indexOf('VERIFIED=0'));
    expect(clearOut).toContain('pgrep -f "/Applications/xdt-maker\\.app/"');
    expect(clearOut).not.toContain('pgrep -f "/Applications/xdt-maker\\.app/Contents/MacOS/"');
    expect(verify).toContain('pgrep -f "/Applications/xdt-maker\\.app/Contents/MacOS/"');
  });

  it('escalates SIGKILL at exitKillAfterSeconds and aborts (exit 1) at exitAbortAfterSeconds', () => {
    const t = DEFAULT_MAC_UPDATE_SCRIPT_TIMINGS;
    const killIdx = script.indexOf(`-eq ${t.exitKillAfterSeconds} `);
    const abortIdx = script.indexOf(`-ge ${t.exitAbortAfterSeconds} `);
    expect(killIdx).toBeGreaterThan(-1);
    expect(abortIdx).toBeGreaterThan(killIdx);
    const abortBlock = script.slice(abortIdx, script.indexOf('done', abortIdx));
    expect(abortBlock).toContain('exit 1');
    expect(script.slice(killIdx, abortIdx)).toContain('kill -9 12345');
  });

  it('final SIGKILL sweep sits directly before the swap with no sleep between', () => {
    const sweepIdx = script.indexOf('SIGKILL stragglers just before swap');
    const setAsideIdx = script.indexOf('! mv "/Applications/xdt-maker.app" ');
    expect(sweepIdx).toBeGreaterThan(-1);
    expect(setAsideIdx).toBeGreaterThan(sweepIdx);
    expect(script.slice(sweepIdx, setAsideIdx)).not.toContain('sleep');
  });

  it('puts the complete new app beside the installed one before touching it', () => {
    const stagedIdx = script.indexOf('mv "$NEW_APP" "/Applications/.xdt-maker.app.cindy-update-$$-incoming"');
    expect(stagedIdx).toBeGreaterThan(-1);
    expect(script.indexOf('! mv "/Applications/xdt-maker.app" ')).toBeGreaterThan(stagedIdx);
    expect(script.slice(0, script.indexOf('SWAP FAILED — restoring the previous app')))
      .not.toContain('rm -rf "/Applications/xdt-maker.app"');
  });

  it('gates the open retry on the first open having failed', () => {
    expect(script).toContain('] && [ "$OPEN_EXIT" -ne 0 ]; then');
  });

  it('finds the top-level app bundle without GNU-only find options', () => {
    expect(script).toContain('for candidate in "/tmp/xdt-maker-update-1"/*.app; do');
    expect(script).toContain('if [ -d "$candidate" ]; then');
    expect(script).not.toContain('-maxdepth');
  });

  it('marks update-launched candidates so the app can recover presentation after unlock', () => {
    const openLines = script.split('\n').filter((line) => /^\s*open /.test(line));
    expect(openLines).toHaveLength(3);
    for (const line of openLines) {
      expect(line).toContain(`--args "${MACOS_UPDATE_RELAUNCH_ARG}"`);
    }
  });

  it.runIf(process.platform !== 'win32')('renders to valid bash (bash -n)', () => {
    const tmp = path.join(os.tmpdir(), `xdt-script-syntax-${process.pid}.sh`);
    fs.writeFileSync(tmp, script, { mode: 0o755 });
    try {
      execFileSync('/bin/bash', ['-n', tmp]);
    } finally {
      fs.rmSync(tmp, { force: true });
    }
  });
});

interface Sandbox {
  appPath: string;
  logPath: string;
  binDir: string;
  params: MacUpdateScriptParams;
  launchRequest: string;
  children: { child: ChildProcess; closed: Promise<void> }[];
}

function shellScript(body: string): string {
  return `#!/bin/bash\n${body}\n`;
}

const fakeApp = shellScript('exec -a "$0" /bin/sleep 30');

function makeSandbox(root: string, openBehavior: 'launch' | 'noop', includeNewApp: boolean): Sandbox {
  const appPath = path.join(root, 'Installed', 'fake (2).app');
  const helperDir = path.join(appPath, 'Contents', 'Frameworks', 'fake Helper (Renderer).app', 'Contents', 'MacOS');
  const mainDir = path.join(appPath, 'Contents', 'MacOS');
  fs.mkdirSync(helperDir, { recursive: true });
  fs.mkdirSync(mainDir, { recursive: true });
  fs.writeFileSync(path.join(mainDir, 'fakemain'), fakeApp, { mode: 0o755 });
  fs.writeFileSync(path.join(helperDir, 'fakehelper'), fakeApp, { mode: 0o755 });
  fs.writeFileSync(path.join(appPath, 'Contents', 'version.txt'), 'old');

  const stage = path.join(root, 'stage');
  if (includeNewApp) {
    const newApp = path.join(stage, 'fake (2).app');
    fs.mkdirSync(path.join(newApp, 'Contents', 'MacOS'), { recursive: true });
    fs.writeFileSync(
      path.join(newApp, 'Contents', 'MacOS', 'fakemain'),
      fakeApp,
      { mode: 0o755 },
    );
    fs.writeFileSync(path.join(newApp, 'Contents', 'version.txt'), 'new');
  } else {
    fs.mkdirSync(path.join(stage, 'not-an-app'), { recursive: true });
    fs.writeFileSync(path.join(stage, 'not-an-app', 'README.txt'), 'no bundle');
  }
  const zipPath = path.join(root, 'update.zip');
  execFileSync('/usr/bin/ditto', ['-c', '-k', stage, zipPath]);

  const binDir = path.join(root, 'bin');
  fs.mkdirSync(binDir);
  const launchRequest = path.join(binDir, 'launch-request');
  fs.writeFileSync(launchRequest, '');
  const openBody = openBehavior === 'launch'
    ? 'echo "$1" >> "${0%/*}/launch-request"'
    : 'exit 0';
  fs.writeFileSync(path.join(binDir, 'open'), shellScript(openBody), { mode: 0o755 });

  const logPath = path.join(root, 'cindy-update.log');
  const params = makeParams({
    appPath,
    appName: 'fake (2)',
    extractDir: path.join(root, 'extract'),
    zipPath,
    lockFilePath: path.join(root, 'update.lock'),
    scriptPath: path.join(root, 'update.sh'),
    logPath,
    timings: {
      exitKillAfterSeconds: 2,
      exitAbortAfterSeconds: 6,
      verifyTimeoutSeconds: 3,
      verifyRetryAtSeconds: 2,
    },
  });
  return { appPath, logPath, binDir, params, launchRequest, children: [] };
}

function trackChild(sb: Sandbox, child: ChildProcess): ChildProcess {
  const closed = new Promise<void>((resolve) => child.once('close', () => resolve()));
  sb.children.push({ child, closed });
  return child;
}

function startFakeProcess(sb: Sandbox, cmd: string, args: string[] = []): ChildProcess {
  return trackChild(sb, spawn(cmd, args, { stdio: 'ignore' }));
}

function requirePid(child: ChildProcess): number {
  if (child.pid === undefined) {
    child.once('error', () => {});
    throw new Error('fixture process failed to spawn');
  }
  return child.pid;
}

async function withSandbox(
  openBehavior: 'launch' | 'noop',
  run: (sb: Sandbox) => Promise<void>,
  includeNewApp = true,
): Promise<void> {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'xdt-upd-test-'));
  try {
    const sb = makeSandbox(root, openBehavior, includeNewApp);
    try {
      await run(sb);
    } finally {
      for (const { child } of sb.children) {
        if (child.pid !== undefined && child.exitCode === null && child.signalCode === null) {
          child.kill('SIGKILL');
        }
      }
      await Promise.all(sb.children.map(({ closed }) => closed));
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

async function runScript(sb: Sandbox): Promise<void> {
  const script = buildMacOSUpdateScript(sb.params);
  fs.writeFileSync(sb.params.scriptPath, script, { mode: 0o755 });
  const watcher = fs.watch(sb.launchRequest);
  try {
    await new Promise<void>((resolve, reject) => {
      watcher.once('error', reject);
      watcher.once('change', () => {
        watcher.close();
        try {
          expect(fs.readFileSync(sb.launchRequest, 'utf8')).toBe(`${sb.appPath}\n`);
          startFakeProcess(sb, path.join(sb.appPath, 'Contents', 'MacOS', 'fakemain')).once('error', reject);
        } catch (err) {
          reject(err);
        }
      });
      trackChild(sb, execFile('/bin/bash', [sb.params.scriptPath], {
        env: { ...process.env, PATH: `${sb.binDir}:${process.env.PATH}` },
        timeout: 60_000,
      }, (err) => (err && err.killed ? reject(err) : resolve())));
    });
  } finally {
    watcher.close();
  }
}

describe.runIf(isDarwin)('generated script behavior (darwin)', () => {
  it('SIGKILLs a hung app PID, clears a surviving Frameworks helper, swaps and verifies', async () => {
    await withSandbox('launch', async (sb) => {
      const hung = startFakeProcess(sb, '/bin/sleep', ['30']);
      const helper = startFakeProcess(
        sb,
        path.join(sb.appPath, 'Contents', 'Frameworks', 'fake Helper (Renderer).app', 'Contents', 'MacOS', 'fakehelper'),
      );
      sb.params.pid = requirePid(hung);
      requirePid(helper);

      await runScript(sb);
      const log = fs.readFileSync(sb.logPath, 'utf8');

      expect(log).toContain('exit appears hung, sending SIGKILL');
      expect(hung.signalCode).toBe('SIGKILL');
      expect(log).toMatch(/terminating before swap|SIGKILL stragglers just before swap/);
      expect(helper.signalCode).not.toBeNull();
      expect(log.indexOf('terminating before swap')).toBeLessThan(log.indexOf('Setting old app aside'));
      expect(fs.readFileSync(path.join(sb.appPath, 'Contents', 'version.txt'), 'utf8')).toBe('new');
      expect(log).toContain('PROCESS VERIFIED');
      expect(fs.existsSync(sb.params.lockFilePath)).toBe(false);
      expect(fs.existsSync(sb.params.zipPath)).toBe(false);
      expect(fs.readdirSync(path.dirname(sb.appPath))).toEqual([path.basename(sb.appPath)]);
    });
  }, 60_000);

  it('logs PROCESS START FAILED when the relaunched app never comes up', async () => {
    await withSandbox('noop', async (sb) => {
      sb.params.pid = requirePid(startFakeProcess(sb, '/bin/sleep', ['1']));

      await runScript(sb);
      const log = fs.readFileSync(sb.logPath, 'utf8');

      expect(log).toContain(`PROCESS START FAILED: fake (2) NOT running ${sb.params.timings!.verifyTimeoutSeconds}s after open`);
      expect(log).not.toContain('PROCESS VERIFIED');
      expect(fs.readFileSync(path.join(sb.appPath, 'Contents', 'version.txt'), 'utf8')).toBe('new');
    });
  }, 60_000);

  it('keeps the old bundle and releases the lock when the archive has no app bundle', async () => {
    await withSandbox('noop', async (sb) => {
      sb.params.pid = requirePid(startFakeProcess(sb, '/bin/sleep', ['1']));

      await runScript(sb);
      const log = fs.readFileSync(sb.logPath, 'utf8');

      expect(log).toContain(`FATAL: no .app found in ${sb.params.extractDir}`);
      expect(log).not.toContain('Setting old app aside');
      expect(fs.readFileSync(path.join(sb.appPath, 'Contents', 'version.txt'), 'utf8')).toBe('old');
      expect(fs.existsSync(sb.params.lockFilePath)).toBe(false);
    }, false);
  }, 60_000);

  it.each([
    ['installs an update signed by the same developer', 'TEAMAAAAAA', 'TEAMAAAAAA', 'new', 'signature verified for team TEAMAAAAAA'],
    ['rejects an update signed by another developer', 'TEAMAAAAAA', 'TEAMBBBBBB', 'old', 'SIGNATURE REJECTED'],
    ['rejects an unsigned update', 'TEAMAAAAAA', '', 'old', 'SIGNATURE REJECTED'],
    ['still updates an installed app without a developer team', 'not set', '', 'new', 'signature check skipped'],
  ] as const)('%s', async (_name, installedTeam, updateTeam, version, message) => {
    await withSandbox('launch', async (sb) => {
      sb.params.pid = requirePid(startFakeProcess(sb, 'sleep', ['1']));
      fs.writeFileSync(path.join(sb.binDir, 'codesign'), shellScript([
        `if [ "$1" = -dv ]; then echo 'TeamIdentifier=${installedTeam}' >&2; exit 0; fi`,
        `case "$*" in *'leaf[subject.OU] = "${updateTeam}"'*) exit 0 ;; esac`,
        'exit 3',
      ].join('\n')), { mode: 0o755 });

      await runScript(sb);
      const log = fs.readFileSync(sb.logPath, 'utf8');

      expect(log).toContain(message);
      expect(fs.readFileSync(path.join(sb.appPath, 'Contents', 'version.txt'), 'utf8')).toBe(version);
      expect(fs.readFileSync(sb.launchRequest, 'utf8')).toBe(`${sb.appPath}\n`);
      expect(fs.existsSync(sb.params.lockFilePath)).toBe(false);
      expect(fs.existsSync(sb.params.zipPath)).toBe(false);
      if (version === 'old') expect(log).not.toContain('Staging new app');
    });
  }, 60_000);

  it('rejects a modified bundle and a different team with the system codesign', () => {
    const script = buildMacOSUpdateScript(makeParams());
    const requirement = script.split('\n').find((line) => line.includes('SIGNED_BY='))!.trim();
    const verify = (team: string, target: string) => spawnSync('bash', ['-c',
      `TEAM_ID=${team}; ${requirement}; codesign --verify --strict -R "$SIGNED_BY" "$1"`, 'verify', target]);
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'xdt-upd-sign-'));
    try {
      const binary = path.join(root, 'tool');
      fs.copyFileSync('/bin/ls', binary);
      execFileSync('codesign', ['--force', '--sign', '-', binary], { stdio: 'ignore' });
      const result = verify('TEAMAAAAAA', binary);
      expect(result.status).toBe(3);
      expect(result.stderr.toString()).toContain('failed to satisfy specified code requirement');
      fs.appendFileSync(binary, 'changed');
      expect(verify('TEAMAAAAAA', binary).status).toBe(1);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it.each([
    ['staging the new app', '*cindy-update-*-incoming', 'STAGING FAILED'],
    ['setting the old app aside', '*cindy-update-*-previous', 'could not set the installed app aside'],
    ['moving the new app into place', '*/Installed/fake\\ \\(2\\).app', 'SWAP FAILED — restoring the previous app'],
  ] as const)('keeps the old app installed and reopens it when %s fails', async (_step, failingTarget, message) => {
    await withSandbox('launch', async (sb) => {
      sb.params.pid = requirePid(startFakeProcess(sb, 'sleep', ['1']));
      const failOnce = path.join(sb.binDir, 'mv-failed');
      fs.writeFileSync(path.join(sb.binDir, 'mv'), shellScript([
        `case "$2" in ${failingTarget}) [ -e "${failOnce}" ] || { : > "${failOnce}"; exit 1; } ;; esac`,
        'exec /bin/mv "$@"',
      ].join('\n')), { mode: 0o755 });

      await runScript(sb);
      const log = fs.readFileSync(sb.logPath, 'utf8');

      expect(fs.existsSync(failOnce)).toBe(true);
      expect(log).toContain(message);
      expect(log).toContain('UPDATE NOT APPLIED — reopening the installed version');
      expect(fs.readFileSync(path.join(sb.appPath, 'Contents', 'version.txt'), 'utf8')).toBe('old');
      expect(fs.readFileSync(sb.launchRequest, 'utf8')).toBe(`${sb.appPath}\n`);
      expect(fs.readdirSync(path.dirname(sb.appPath))).toEqual([path.basename(sb.appPath)]);
      expect(fs.existsSync(sb.params.lockFilePath)).toBe(false);
      expect(fs.existsSync(sb.params.zipPath)).toBe(true);
    });
  }, 60_000);

  it('leaves the old app untouched when its folder is not writable', async () => {
    await withSandbox('launch', async (sb) => {
      sb.params.pid = requirePid(startFakeProcess(sb, 'sleep', ['1']));
      const folder = path.dirname(sb.appPath);
      fs.chmodSync(folder, 0o555);
      try {
        await runScript(sb);
      } finally {
        fs.chmodSync(folder, 0o755);
      }

      expect(fs.readFileSync(sb.logPath, 'utf8')).toContain('STAGING FAILED');
      expect(fs.readFileSync(path.join(sb.appPath, 'Contents', 'version.txt'), 'utf8')).toBe('old');
      expect(fs.existsSync(path.join(sb.appPath, 'Contents', 'MacOS', 'fakemain'))).toBe(true);
    });
  }, 60_000);

  it('clears leftovers from an interrupted update', async () => {
    await withSandbox('launch', async (sb) => {
      sb.params.pid = requirePid(startFakeProcess(sb, 'sleep', ['1']));
      const folder = path.dirname(sb.appPath);
      for (const kind of ['incoming', 'previous']) {
        fs.mkdirSync(path.join(folder, `.${path.basename(sb.appPath)}.cindy-update-1-${kind}`, 'Contents'), { recursive: true });
      }

      await runScript(sb);

      expect(fs.readFileSync(path.join(sb.appPath, 'Contents', 'version.txt'), 'utf8')).toBe('new');
      expect(fs.readdirSync(folder)).toEqual([path.basename(sb.appPath)]);
    });
  }, 60_000);
});
