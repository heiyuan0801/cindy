import { afterEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  handlers: new Map<string, (event: object) => unknown>(),
  openMo: false,
  attach: vi.fn(),
  cleared: vi.fn(),
  scoped: vi.fn(),
  regionalAuth: vi.fn(),
  notifyOnline: vi.fn(),
  dispose: vi.fn(),
}));

vi.mock('electron', () => ({
  app: {
    getPath: () => '/tmp/cindy-structured-runtime-test',
    getVersion: () => '1.0.0',
    getLocale: () => 'en',
  },
  BrowserWindow: { getAllWindows: () => [] },
  ipcMain: {
    handle: (channel: string, handler: (event: object) => unknown) =>
      mocks.handlers.set(channel, handler),
  },
  net: { isOnline: () => true },
  powerMonitor: { on: vi.fn(), removeListener: vi.fn() },
}));
vi.mock('@cindy/maker-shared/brand-identity', async original => ({
  ...await original<typeof import('@cindy/maker-shared/brand-identity')>(),
  get IS_OPENMO_DESKTOP() { return mocks.openMo; },
}));
vi.mock('../openmoCrash', () => ({ openMoCrashes: () => mocks.openMo ? { attach: mocks.attach } : undefined }));
vi.mock('../../authManager', () => ({
  getAuthState: mocks.regionalAuth,
  getDeviceId: () => 'test-device',
  onAuthStateChange: () => () => {},
}));
vi.mock('../../lifecycle', () => ({ onQuit: vi.fn() }));
vi.mock('../../logger', () => ({ createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() }) }));
vi.mock('../../maker-host/outbound-fetch.desktop', () => ({ outboundFetch: vi.fn() }));
vi.mock('../../security/trustedAppRenderer.js', () => ({ assertTrustedAppRendererEvent: vi.fn() }));
vi.mock('../../utils/ipcValidate.js', () => ({
  throwIpcError: (code: string, message: string) => {
    throw new Error(`[${code}] ${message}`);
  },
}));
vi.mock('../diagnosticQueueFile', () => ({ createDiagnosticQueueFileStorage: vi.fn() }));
vi.mock('../diagnosticSink', () => ({ setStructuredDiagnosticRecorder: vi.fn() }));
vi.mock('../structuredDiagnostics', () => ({
  DiagnosticsUnavailableError: class extends Error {},
  STRUCTURED_DIAGNOSTICS_FILE_NAME: 'structured-events.json',
  createStructuredDiagnosticsService: () => ({
    start: vi.fn(async () => {}),
    subscribe: () => () => {},
    notifyOnline: mocks.notifyOnline,
    notifyAuthScopeChanged: mocks.scoped,
    clearOnSignOut: mocks.cleared,
    dispose: mocks.dispose,
  }),
}));

import { acceptOpenMoRelayResult } from '../../device-link/openmoRelayIdentity';
import { disposeDesktopStructuredDiagnostics, initDesktopStructuredDiagnostics, noteStructuredDiagnosticsAuthSettled, scopeForUserId } from '../structuredDiagnosticsRuntime';

afterEach(() => {
  disposeDesktopStructuredDiagnostics();
  acceptOpenMoRelayResult({ status: 'signed-out' });
  mocks.openMo = false;
  mocks.handlers.clear();
  mocks.notifyOnline.mockReset();
});

describe('structured diagnostics runtime network trigger', () => {
  it('waits for website identity and invalidates diagnostics when the verified OpenMo account changes', () => {
    mocks.openMo = true;
    mocks.regionalAuth.mockClear();
    mocks.attach.mockClear();
    const connect = (id: string) => acceptOpenMoRelayResult({
      status: 'connected', profile: { id, name: 'Test', email: '', balance: null },
    });
    initDesktopStructuredDiagnostics({
      evaluatePolicy: () => 'off',
      evaluateManualConsent: async () => ({ kind: 'denied', reason: 'not-configured' }),
      resolveTarget: () => null, countPendingCrashMarkers: () => 0, onNetworkOnline: vi.fn(),
    });
    noteStructuredDiagnosticsAuthSettled();
    expect(mocks.attach).toHaveBeenLastCalledWith(undefined);
    connect('31');
    expect(mocks.attach).toHaveBeenLastCalledWith(scopeForUserId('31'));
    connect('31');
    expect(mocks.attach).toHaveBeenCalledTimes(2);
    connect('42');
    expect(mocks.attach).toHaveBeenLastCalledWith(scopeForUserId('42'));
    acceptOpenMoRelayResult({ status: 'signed-out' });
    expect(mocks.attach).toHaveBeenLastCalledWith(null);
    expect(mocks.cleared).toHaveBeenCalledTimes(2);
    expect(mocks.regionalAuth).not.toHaveBeenCalled();
    disposeDesktopStructuredDiagnostics();
    mocks.attach.mockClear();
    connect('43');
    expect(mocks.attach).not.toHaveBeenCalled();
  });

  it('triggers crash backfill even while structured diagnostics is cooling down', () => {
    mocks.notifyOnline.mockReturnValue(false);
    const onNetworkOnline = vi.fn();
    initDesktopStructuredDiagnostics({
      evaluatePolicy: () => 'off',
      evaluateManualConsent: async () => ({ kind: 'denied', reason: 'not-configured' }),
      resolveTarget: () => null,
      countPendingCrashMarkers: () => 0,
      onNetworkOnline,
    });
    mocks.handlers.get('log-upload:network-online')!({});
    expect(mocks.notifyOnline).toHaveBeenCalledTimes(1);
    expect(onNetworkOnline).toHaveBeenCalledTimes(1);
  });
});
