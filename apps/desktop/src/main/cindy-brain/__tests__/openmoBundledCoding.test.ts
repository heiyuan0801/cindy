import path from 'node:path';
import { expect, it, vi } from 'vitest';
import { createGhostProductionCallbacks } from './ghostProductionCallbacksFixture';
import codingTools from '../../../shared/openmoCodingTools.json';
import { throwIpcError } from '../../utils/ipcValidate';

const createCallbacks = createGhostProductionCallbacks<{
  pick(event: { sender: object }, id?: unknown): Promise<{ filePath?: string; canceled?: true }>;
}>({ callbacks: { pick: ['ipcMain.handle', 'ghosts:pick-file'] } });

function fixture(openmo = true, host = false) {
  const trust = vi.fn();
  const showOpenDialog = vi.fn().mockResolvedValue({ canceled: true, filePaths: [] });
  const { pick } = createCallbacks({
    assertTrustedAppRendererEvent: trust, IS_OPENMO_DESKTOP: openmo, codingTools, isHostClientMode: () => host,
    throwIpcError, path, app: { isPackaged: false, getAppPath: () => '/test' },
    BrowserWindow: { fromWebContents: () => null }, dialog: { showOpenDialog },
  });
  return { pick, trust, showOpenDialog };
}

it('offers exactly the packaged adapters and keeps generic file selection unchanged', async () => {
  const { pick, trust, showOpenDialog } = fixture();
  for (const tool of codingTools) {
    expect(await pick({ sender: {} }, tool.id)).toEqual({
      filePath: path.join('/test', 'resources', 'dist', 'openmo-coding-tools', 'openmo-' + tool.id + '-acp.cindy'),
    });
  }
  expect(showOpenDialog).not.toHaveBeenCalled();
  expect(await pick({ sender: {} })).toEqual({ canceled: true });
  expect(trust).toHaveBeenCalledTimes(codingTools.length + 1);
  expect(showOpenDialog).toHaveBeenCalledOnce();
});

it('refuses paths, unsupported runtimes and untrusted renderers', async () => {
  for (const [enabled, host] of [[false, false], [true, true]]) {
    await expect(fixture(enabled, host).pick({ sender: {} }, 'vibe')).rejects.toThrow();
  }
  const { pick, trust } = fixture();
  for (const bad of ['../vibe', '', '__proto__', null, ['junie'], { id: 'vibe' }]) {
    await expect(pick({ sender: {} }, bad)).rejects.toThrow('Unknown local coding tool');
  }
  trust.mockImplementationOnce(() => { throw new Error('untrusted'); });
  await expect(pick({ sender: {} }, 'junie')).rejects.toThrow('untrusted');
});
