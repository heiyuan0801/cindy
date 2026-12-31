import { startRelayServer, checkPairedTurn } from './core.mjs';

const handle = await startRelayServer({
  dataDir: '/var/lib/openmo-relay', host: '127.0.0.1', port: 47820,
  trustProxyHeaders: true, publicUrl: 'https://relay.openmo.dev', openMoOfficial: true,
  turnUrl: 'turns:turn.openmo.dev:5349?transport=tcp',
  turnReady: async () => {
    try { await checkPairedTurn('/run/openmo-relay-turn.sock'); return true; }
    catch { return false; }
  },
});

const shutdown = () => { void handle.close(); };
process.once('SIGINT', shutdown);
process.once('SIGTERM', shutdown);
