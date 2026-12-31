import { prepareOptionalPiRuntime, type PiRuntimeRecovery } from './pi-runtime-recovery.js';
import { IS_OPENMO_DESKTOP } from '@cindy/maker-shared/brand-identity';
import type { AgentBinaryKind } from './binaryStatus.js';
import type { PrepareOpts, PrepareResult } from './types.js';

export function createDesktopEngineStartup(ports: {
  hostClientMode: boolean;
  isPackaged: boolean;
  platform: 'darwin' | 'win32' | 'linux';
  markRendererAlive(): void;
  registerLocalServices(): Promise<void>;
  hasCachedManifest(): boolean;
  fetchManifest(timeoutMs: number): Promise<unknown>;
  prepare(kind: AgentBinaryKind, options: PrepareOpts): Promise<PrepareResult>;
  isEngineDisabled?(kind: 'claude-code' | 'codex'): boolean;
  cleanupObsoleteVersions?(kind: 'claude-code' | 'codex', activeBinaryPath: string): Promise<void> | void;
  isClaudeAuthRevoked(): boolean;
  refreshClaudeLoginStatus(): Promise<unknown>;
  ensureRipgrepReady(): unknown;
  canRegisterPi(): boolean;
  createPiRecovery(): PiRuntimeRecovery;
  startBackgroundUpdates(): void;
  onStartupReady(): void;
  logRipgrepFailure(message: string): void;
  logPiFailure(message: string | undefined): void;
}) {
  const recovery = ports.hostClientMode ? null : ports.createPiRecovery();
  const skipped = { status: 'skipped' } as const;
  let obsoleteCleanupState: 'pending' | 'running' | 'done' = 'pending';
  let backgroundUpdatesStarted = false;
  const installs = new AbortController();
  const attempted = new Set<'claude-code' | 'codex'>();

  function installMissing(kind: 'claude-code' | 'codex', local: PrepareResult) {
    if (!IS_OPENMO_DESKTOP || !ports.isPackaged || local.ready || local.error !== 'runtime_not_installed'
      || attempted.has(kind) || installs.signal.aborted || ports.isEngineDisabled?.(kind)) return;
    attempted.add(kind);
    void ports.prepare(kind, {
      checkForUpdates: false,
      broadcastProgress: false,
      broadcastFailure: false,
      signal: installs.signal,
    }).then(async result => {
      if (result.ready && !installs.signal.aborted && kind === 'claude-code' && !ports.isClaudeAuthRevoked()) {
        await ports.refreshClaudeLoginStatus();
      }
    }).catch(() => {
      if (!installs.signal.aborted) console.warn('OpenMo engine setup failed', kind);
    });
  }

  return {
    retryPi: () => { void recovery?.retryNow('window-focus'); },
    dispose: () => {
      installs.abort();
      recovery?.dispose();
    },
    async checkEnvironment() {
      ports.markRendererAlive();
      const { platform } = ports;
      if (ports.hostClientMode) {
        await ports.registerLocalServices();
        ports.onStartupReady();
        return { claudeCode: skipped, codex: skipped, pi: skipped, ripgrep: skipped, allPassed: true, platform };
      }

      if (!IS_OPENMO_DESKTOP && ports.isPackaged && !ports.hasCachedManifest()) await ports.fetchManifest(2_500);
      const localOptions = { localOnly: true, broadcastProgress: false, broadcastFailure: false };
      const claudeDisabled = ports.isEngineDisabled?.('claude-code') === true;
      const codexDisabled = ports.isEngineDisabled?.('codex') === true;
      const claude: PrepareResult = claudeDisabled
        ? { ready: false, error: 'engine_disabled', downloaded: false }
        : await ports.prepare('claude-code', localOptions);
      const codex: PrepareResult = codexDisabled
        ? { ready: false, error: 'engine_disabled', downloaded: false }
        : await ports.prepare('codex', localOptions);
      if (obsoleteCleanupState === 'pending') {
        obsoleteCleanupState = 'running';
        try {
          if (claude.ready && claude.path) await ports.cleanupObsoleteVersions?.('claude-code', claude.path);
          if (codex.ready && codex.path) await ports.cleanupObsoleteVersions?.('codex', codex.path);
          obsoleteCleanupState = 'done';
        } finally {
          if (obsoleteCleanupState === 'running') {
            obsoleteCleanupState = backgroundUpdatesStarted ? 'done' : 'pending';
          }
        }
      }
      if (!claudeDisabled && claude.ready && !ports.isClaudeAuthRevoked()) void ports.refreshClaudeLoginStatus();
      const engines = {
        claudeCode: claudeDisabled
          ? skipped
          : { status: claude.ready ? 'passed' as const : 'failed' as const, path: claude.path },
        codex: codexDisabled
          ? skipped
          : { status: codex.ready ? 'passed' as const : 'skipped' as const, path: codex.path },
      };

      try {
        ports.ensureRipgrepReady();
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        ports.logRipgrepFailure(message);
        return { ...engines, pi: skipped, ripgrep: { status: 'failed' as const, error: message }, allPassed: false, platform };
      }

      const pi = await prepareOptionalPiRuntime({
        prepare: () => ports.prepare('pi', localOptions),
        register: ports.canRegisterPi,
      });
      if (pi.status === 'failed') {
        recovery?.markUnavailable(pi.error === 'runtime_not_installed' ? 'manifest_failed' : pi.error);
        ports.logPiFailure(pi.error);
      }

      await ports.registerLocalServices();
      backgroundUpdatesStarted = true;
      if (obsoleteCleanupState === 'pending') obsoleteCleanupState = 'done';
      if (!IS_OPENMO_DESKTOP) ports.startBackgroundUpdates();
      ports.onStartupReady();
      installMissing('claude-code', claude);
      installMissing('codex', codex);
      return { ...engines, pi, ripgrep: { status: 'passed' as const }, allPassed: true, platform };
    },
  };
}
