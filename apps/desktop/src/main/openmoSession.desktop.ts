import { installOpenMoBilling } from './usage/openmoBillingRuntime.desktop.js';
import { app, safeStorage, shell } from 'electron';
import { readFileSync, writeFileSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { createOpenMoAuthorization } from './openmoAuthorization.js';
import { setOpenMoModelAccess } from './maker-host/openmo-model-access.js';
import { bindOpenMoRelayAccess } from './device-link/openmoRelayIdentity.js';

function filename() {
  return join(app.getPath('userData'), 'openmo-desktop-session.enc');
}

function requireEncryption() {
  if (!safeStorage.isEncryptionAvailable() ||
      (process.platform === 'linux' && safeStorage.getSelectedStorageBackend() === 'basic_text')) {
    throw new Error('OpenMo secure storage unavailable');
  }
}

export function desktopAuthorization(focus: () => void) {
  return createOpenMoAuthorization({
    fetch: (input, init) => fetch(input, init),
    open: url => shell.openExternal(url),
    focus,
    models: setOpenMoModelAccess,
    relayAccess: bindOpenMoRelayAccess,
    onBalance: installOpenMoBilling,
    read: () => {
      try {
        const encrypted = readFileSync(filename());
        requireEncryption();
        return safeStorage.decryptString(encrypted);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
        throw error;
      }
    },
    write: token => {
      const file = filename();
      if (token === null) {
        rmSync(file, { force: true });
        return;
      }
      requireEncryption();
      const tmp = file + '.' + randomUUID();
      try {
        writeFileSync(tmp, safeStorage.encryptString(token), { flag: 'wx', mode: 0o600 });
        renameSync(tmp, file);
      } finally {
        rmSync(tmp, { force: true });
      }
    },
  });
}
