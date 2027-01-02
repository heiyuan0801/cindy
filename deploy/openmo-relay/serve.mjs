import { checkOpenMoTurnNetwork, openMoTurnOptions, startRelayServer, writeOpenMoTurnConfig } from './core.mjs';

const dataDir = '/var/lib/openmo-relay';

if (process.argv[2] === 'turn-config') {
  await writeOpenMoTurnConfig(dataDir);
} else if (process.argv[2] === 'turn-check-network') {
  await checkOpenMoTurnNetwork();
} else if (process.argv[2] === 'turn-check') {
  const { turnReady } = openMoTurnOptions(process.env);
  if (!turnReady || !await turnReady()) throw new Error('OPENMO_RELAY_TURN_NOT_READY');
} else if (process.argv[2] === undefined) {
  const handle = await startRelayServer({
    dataDir, host: '127.0.0.1', port: 47820,
    trustProxyHeaders: true, publicUrl: 'https://relay.openmo.dev', openMoOfficial: true,
    ...openMoTurnOptions(process.env),
  });

  const shutdown = () => { void handle.close(); };
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
} else {
  throw new Error('OPENMO_RELAY_UNKNOWN_COMMAND');
}
