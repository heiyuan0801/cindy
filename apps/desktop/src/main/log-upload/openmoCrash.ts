import { app, net } from 'electron';
import { randomUUID } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';

import { IS_OPENMO_DESKTOP } from '@cindy/maker-shared/brand-identity';
import { OpenMoCrashReporter } from '@cindy/maker-shared/openmo-crash';
import { outboundFetch } from '../maker-host/outbound-fetch.desktop';
import { getPreviousRunReports } from '../startup-diagnostics';
import { createDiagnosticQueueFileStorage } from './diagnosticQueueFile';
import { previousOpenMoCrashes } from './openmoCrashCore';

let instance: OpenMoCrashReporter | undefined;

export function openMoCrashes(): OpenMoCrashReporter | undefined {
  if (!IS_OPENMO_DESKTOP || !app.isPackaged) return;
  const platform = process.platform;
  if (platform !== 'darwin' && platform !== 'linux' && platform !== 'win32') return;
  return instance ??= new OpenMoCrashReporter({
    storage: createDiagnosticQueueFileStorage(path.join(app.getPath('userData'), 'diagnostics', 'openmo-crashes-v1.json')),
    version: app.getVersion(),
    platform,
    arch: process.arch,
    osMajor: Number(os.release().split('.')[0]),
    now: Date.now,
    uuid: randomUUID,
    online: () => net.isOnline(),
    async collect() {
      return previousOpenMoCrashes(getPreviousRunReports());
    },
    async post(url, body, signal) {
      const response = await outboundFetch(url, {
        method: 'POST', redirect: 'error', credentials: 'omit', signal,
        headers: { 'Content-Type': 'application/json' }, body,
      });
      return { status: response.status, retryAfter: response.headers.get('retry-after') };
    },
  });
}
