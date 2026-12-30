import path from 'node:path';

import { MACOS_UPDATE_RELAUNCH_ARG } from './updateRelaunchSafety';
import { parseAppUpdateVersion } from './updateVersionPolicy';

export interface MacUpdateScriptTimings {
  exitKillAfterSeconds: number;
  exitAbortAfterSeconds: number;
  verifyTimeoutSeconds: number;
  verifyRetryAtSeconds: number;
}

export const DEFAULT_MAC_UPDATE_SCRIPT_TIMINGS: MacUpdateScriptTimings = {
  exitKillAfterSeconds: 120,
  exitAbortAfterSeconds: 135,
  verifyTimeoutSeconds: 30,
  verifyRetryAtSeconds: 15,
};

export interface MacUpdateScriptParams {
  pid: number;
  appPath: string;
  appName: string;
  extractDir: string;
  zipPath: string;
  lockFilePath: string;
  scriptPath: string;
  logPath: string;
  timings?: Partial<MacUpdateScriptTimings>;
  openMoRelease?: { version: string; sha256: string; arch: string };
}

export const OPENMO_MAC_BUNDLE_ID = 'dev.openmo.desktop';
export const OPENMO_MAC_SIGNING_REQUIREMENT = [
  'anchor apple generic',
  `identifier "${OPENMO_MAC_BUNDLE_ID}"`,
  'certificate 1[field.1.2.840.113635.100.6.2.6] exists',
  'certificate leaf[field.1.2.840.113635.100.6.1.13] exists',
].join(' and ');

function openMoChecks(params: MacUpdateScriptParams) {
  const { openMoRelease: release, appPath, extractDir, zipPath, lockFilePath, scriptPath, logPath } = params;
  if (!release) return null;
  const { version, sha256, arch } = release;
  const updatesDir = path.posix.resolve(path.posix.dirname(logPath), '..', 'updates');
  const archive = path.posix.join(updatesDir, `OpenMo-${version}-darwin-${arch}.zip`);
  if (typeof version !== 'string' || !/^\d+\.\d+\.\d+$/.test(version) || parseAppUpdateVersion(version) !== version ||
      typeof sha256 !== 'string' || !/^[\da-f]{64}$/i.test(sha256) ||
      (arch !== 'arm64' && arch !== 'x64') || params.appName !== 'OpenMo' ||
      path.posix.basename(appPath) !== 'OpenMo.app' ||
      path.posix.basename(path.posix.dirname(logPath)) !== 'logs' ||
      zipPath !== archive || lockFilePath !== path.posix.join(updatesDir, '.updating') ||
      [appPath, extractDir, zipPath, lockFilePath, scriptPath, logPath].some(
        value => !path.posix.isAbsolute(value) || /["$`\\\r\n]/.test(value),
      )) throw new Error('Invalid OpenMo release');
  const cpu = arch === 'x64' ? 'x86_64' : arch;
  return {
    updatesDir,
    archive: [
      'PATH=/usr/bin:/bin:/usr/sbin:/sbin',
      'export LC_ALL=C',
      'clear_archive() {',
      `    if [ ! -L "${updatesDir}" ] && [ -f "${archive}" ] && [ ! -L "${archive}" ]; then`,
      `        /bin/rm -f "${archive}"`,
      '    fi',
      '}',
      'reject_update() {',
      `    echo "[$(date)] OpenMo update rejected: $1" >> "${logPath}"`,
      '    clear_archive',
      '    keep_old_app',
      '}',
      `[ ! -L "${updatesDir}" ] && [ -f "${zipPath}" ] && [ ! -L "${zipPath}" ] || reject_update archive`,
      `DIGEST=$(/usr/bin/shasum -a 256 < "${zipPath}") || reject_update digest`,
      `[ "\${DIGEST%% *}" = "${sha256.toLowerCase()}" ] || reject_update digest`,
    ],
    bundle: [
      'shopt -s dotglob nullglob nocaseglob',
      `BUNDLES=("${extractDir}"/*.app)`,
      'shopt -u dotglob nullglob nocaseglob',
      `NEW_APP="${extractDir}/OpenMo.app"`,
      '[ "${#BUNDLES[@]}" = 1 ] && [ "${BUNDLES[0]}" = "$NEW_APP" ] && [ -d "$NEW_APP" ] && [ ! -L "$NEW_APP" ] || reject_update layout',
      'INFO="$NEW_APP/Contents/Info.plist"',
      `[ "$(/usr/bin/plutil -extract CFBundleIdentifier raw "$INFO")" = "${OPENMO_MAC_BUNDLE_ID}" ] || reject_update identity`,
      `[ "$(/usr/bin/plutil -extract CFBundleShortVersionString raw "$INFO")" = "${version}" ] || reject_update version`,
      `[ "$(/usr/bin/plutil -extract CFBundleVersion raw "$INFO")" = "${version}" ] || reject_update build`,
      '[ "$(/usr/bin/plutil -extract CFBundleExecutable raw "$INFO")" = OpenMo ] || reject_update executable',
      'ARCHS=$(/usr/bin/lipo -archs "$NEW_APP/Contents/MacOS/OpenMo") || reject_update architecture',
      `[[ "$ARCHS" =~ (^|[[:space:]])${cpu}([[:space:]]|$) ]] || reject_update architecture`,
      `TEAM_ID=$(/usr/bin/codesign -dv "${appPath}" 2>&1 | /usr/bin/sed -n 's/^TeamIdentifier=//p')`,
      '[[ "$TEAM_ID" =~ ^[A-Z0-9]{10}$ ]] || reject_update team',
      `SIGNED_BY=${JSON.stringify('=' + OPENMO_MAC_SIGNING_REQUIREMENT + ' and certificate leaf[subject.OU] = "$TEAM_ID"')}`,
      `/usr/bin/codesign --verify --deep --strict -R "$SIGNED_BY" "${appPath}" || reject_update installed_signature`,
      '/usr/bin/codesign --verify --deep --strict -R "$SIGNED_BY" "$NEW_APP" || reject_update new_signature',
      '/usr/sbin/spctl --assess --type execute "$NEW_APP" || reject_update policy',
    ],
  };
}

export function escapeEre(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function buildMacOSUpdateScript(params: MacUpdateScriptParams): string {
  const checks = openMoChecks(params);
  const {
    pid, appPath, appName, extractDir, zipPath, lockFilePath, scriptPath, logPath,
  } = params;
  const t = { ...DEFAULT_MAC_UPDATE_SCRIPT_TIMINGS, ...params.timings };
  const appBinEre = escapeEre(`${appPath}/Contents/MacOS/`);
  const appBundleEre = escapeEre(`${appPath}/`);
  const swapPrefix = path.posix.join(path.posix.dirname(appPath), `.${path.posix.basename(appPath)}.cindy-update-`);
  const incomingPath = `${swapPrefix}$$-incoming`;
  const previousPath = `${swapPrefix}$$-previous`;

  return [
    '#!/bin/bash',
    `echo "[$(date)] Update script started, waiting for PID ${pid}" >> "${logPath}"`,
    `echo "[$(date)] target app=\\"${appPath}\\" appName=\\"${appName}\\"" >> "${logPath}"`,
    '',
    'keep_old_app() {',
    `    rm -rf "${incomingPath}" "${extractDir}" 2>>"${logPath}"`,
    checks ? `    [ -L "${checks.updatesDir}" ] || /bin/rm -f "${lockFilePath}"` : `    rm -f "${lockFilePath}"`,
    `    if [ -d "${appPath}" ]; then`,
    `        echo "[$(date)] UPDATE NOT APPLIED — reopening the installed version" >> "${logPath}"`,
    `        open "${appPath}" --args "${MACOS_UPDATE_RELAUNCH_ARG}" >> "${logPath}" 2>&1`,
    '    fi',
    '    exit 1',
    '}',
    '',
    'WAITED=0',
    `while kill -0 ${pid} 2>/dev/null; do`,
    '    sleep 1',
    '    WAITED=$((WAITED+1))',
    `    if [ "$WAITED" -eq ${t.exitKillAfterSeconds} ]; then`,
    `        echo "[$(date)] PID ${pid} still alive after ${t.exitKillAfterSeconds}s — exit appears hung, sending SIGKILL" >> "${logPath}"`,
    `        kill -9 ${pid} 2>/dev/null`,
    '    fi',
    `    if [ "$WAITED" -ge ${t.exitAbortAfterSeconds} ]; then`,
    `        echo "[$(date)] FATAL: PID ${pid} survived SIGKILL — aborting update" >> "${logPath}"`,
    '        exit 1',
    '    fi',
    'done',
    `echo "[$(date)] Process ${pid} exited, waiting for filesystem to settle" >> "${logPath}"`,
    'sleep 2',
    '',
    ...(checks ? [`[ ! -L "${checks.updatesDir}" ] && [ ! -L "${lockFilePath}" ] || keep_old_app`] : []),
    `echo updating > "${lockFilePath}"`,
    '',
    ...(checks?.archive ?? []),
    `mkdir -p "${extractDir}"`,
    `echo "[$(date)] Extracting: ditto -x -k \\"${zipPath}\\" \\"${extractDir}\\"" >> "${logPath}"`,
    `/usr/bin/ditto -x -k "${zipPath}" "${extractDir}" >> "${logPath}" 2>&1`,
    'DITTO_EXIT=$?',
    `echo "[$(date)] ditto exit code: $DITTO_EXIT" >> "${logPath}"`,
    'if [ $DITTO_EXIT -ne 0 ]; then',
    `    echo "[$(date)] DITTO FAILED — aborting, app left intact" >> "${logPath}"`,
    checks ? '    reject_update extraction' : '    keep_old_app',
    'fi',
    '',
    ...(checks?.bundle ?? [
      'NEW_APP=""',
      `for candidate in "${extractDir}"/*.app; do`,
      '    if [ -d "$candidate" ]; then',
      '        NEW_APP="$candidate"',
      '        break',
      '    fi',
      'done',
      'if [ -z "$NEW_APP" ]; then',
      `    echo "[$(date)] FATAL: no .app found in ${extractDir} — zip layout unexpected" >> "${logPath}"`,
      '    keep_old_app',
      'fi',
      `echo "[$(date)] new app found: $NEW_APP" >> "${logPath}"`,
      '',
      `TEAM_ID=$(codesign -dv "${appPath}" 2>&1 | sed -n 's/^TeamIdentifier=//p')`,
      'if [[ "$TEAM_ID" =~ ^[A-Z0-9]{10}$ ]]; then',
      '    SIGNED_BY="=anchor apple generic and certificate leaf[subject.OU] = \\"$TEAM_ID\\""',
      `    if ! codesign --verify --deep --strict -R "$SIGNED_BY" "$NEW_APP" >> "${logPath}" 2>&1; then`,
      `        echo "[$(date)] SIGNATURE REJECTED — update is not signed by the installed app's developer, app left intact" >> "${logPath}"`,
      `        rm -f "${zipPath}"`,
      '        keep_old_app',
      '    fi',
      `    echo "[$(date)] signature verified for team $TEAM_ID" >> "${logPath}"`,
      'else',
      `    echo "[$(date)] installed app has no developer team — signature check skipped" >> "${logPath}"`,
      'fi',
    ]),
    '',
    `[ -d "${appPath}" ] && rm -rf "${swapPrefix}"* 2>>"${logPath}"`,
    `echo "[$(date)] Staging new app next to the installed one" >> "${logPath}"`,
    `if [ -e "${incomingPath}" ] || [ -e "${previousPath}" ] || ! mv "$NEW_APP" "${incomingPath}" 2>>"${logPath}"; then`,
    `    echo "[$(date)] STAGING FAILED — installed app left intact" >> "${logPath}"`,
    '    keep_old_app',
    'fi',
    ...(checks ? [] : [
      `/usr/bin/xattr -cr "${incomingPath}" 2>>"${logPath}"`,
      `echo "[$(date)] xattr cleared" >> "${logPath}"`,
    ]),
    '',
    `STRAY_PIDS=$(pgrep -f "${appBundleEre}")`,
    'if [ -n "$STRAY_PIDS" ]; then',
    `    echo "[$(date)] instance(s) launched during update ($STRAY_PIDS) — terminating before swap" >> "${logPath}"`,
    '    kill $STRAY_PIDS 2>/dev/null',
    '    for i in 1 2 3 4 5; do',
    `        pgrep -f "${appBundleEre}" >/dev/null || break`,
    '        sleep 1',
    '    done',
    'fi',
    `STRAY_PIDS=$(pgrep -f "${appBundleEre}")`,
    'if [ -n "$STRAY_PIDS" ]; then',
    `    echo "[$(date)] SIGKILL stragglers just before swap: $STRAY_PIDS" >> "${logPath}"`,
    '    kill -9 $STRAY_PIDS 2>/dev/null',
    'fi',
    '',
    `echo "[$(date)] Setting old app aside: ${appPath}" >> "${logPath}"`,
    `if [ -e "${appPath}" ] && ! mv "${appPath}" "${previousPath}" 2>>"${logPath}"; then`,
    `    echo "[$(date)] SWAP FAILED — could not set the installed app aside" >> "${logPath}"`,
    '    keep_old_app',
    'fi',
    `echo "[$(date)] Moving new app into place" >> "${logPath}"`,
    `mv "${incomingPath}" "${appPath}" 2>>"${logPath}"`,
    'MV_EXIT=$?',
    `echo "[$(date)] mv exit code: $MV_EXIT" >> "${logPath}"`,
    `if [ $MV_EXIT -ne 0 ] || [ ! -d "${appPath}" ]; then`,
    `    echo "[$(date)] SWAP FAILED — restoring the previous app" >> "${logPath}"`,
    `    if [ -d "${previousPath}" ]; then`,
    `        rm -rf "${appPath}" 2>>"${logPath}"`,
    `        mv "${previousPath}" "${appPath}" 2>>"${logPath}"`,
    '    fi',
    `    [ -d "${appPath}" ] || echo "[$(date)] FATAL: APP MISSING at \\"${appPath}\\"; previous copy kept at \\"${previousPath}\\"" >> "${logPath}"`,
    '    keep_old_app',
    'fi',
    `rm -rf "${previousPath}" 2>>"${logPath}"`,
    '',
    `rm -f "${lockFilePath}"`,
    '',
    `echo "[$(date)] Starting app: open \\"${appPath}\\" --args \\"${MACOS_UPDATE_RELAUNCH_ARG}\\"" >> "${logPath}"`,
    `open "${appPath}" --args "${MACOS_UPDATE_RELAUNCH_ARG}" >> "${logPath}" 2>&1`,
    'OPEN_EXIT=$?',
    `echo "[$(date)] open exit code: $OPEN_EXIT" >> "${logPath}"`,
    '',
    'VERIFIED=0',
    `for i in $(seq 1 ${t.verifyTimeoutSeconds}); do`,
    `    if pgrep -f "${appBinEre}" >/dev/null 2>&1; then`,
    '        VERIFIED=1',
    '        break',
    '    fi',
    `    if [ "$i" -eq ${t.verifyRetryAtSeconds} ] && [ "$OPEN_EXIT" -ne 0 ]; then`,
    `        echo "[$(date)] initial open failed (exit $OPEN_EXIT), still not up after ${t.verifyRetryAtSeconds}s — retrying open" >> "${logPath}"`,
    `        open "${appPath}" --args "${MACOS_UPDATE_RELAUNCH_ARG}" >> "${logPath}" 2>&1`,
    '        OPEN_EXIT=$?',
    '    fi',
    '    sleep 1',
    'done',
    'if [ "$VERIFIED" -eq 1 ]; then',
    `    echo "[$(date)] PROCESS VERIFIED: ${appName} main process is running; window activation is a separate presentation state" >> "${logPath}"`,
    'else',
    `    echo "[$(date)] PROCESS START FAILED: ${appName} NOT running ${t.verifyTimeoutSeconds}s after open — likely Gatekeeper-blocked or new bundle is corrupt" >> "${logPath}"`,
    'fi',
    '',
    `rm -rf "${extractDir}"`,
    checks ? 'clear_archive' : `rm -f "${zipPath}"`,
    `echo "[$(date)] Cleanup done" >> "${logPath}"`,
    `rm -f "${scriptPath}"`,
  ].join('\n');
}
