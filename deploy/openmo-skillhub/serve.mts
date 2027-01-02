import { readFileSync } from 'node:fs';
import { createMarketServer, tokenFrom } from './server.mts';

const token = tokenFrom(process.env.OPENMO_SKILLHUB_PUBLISH_TOKEN_FILE!);
const options = process.env.OPENMO_SKILLHUB_COMMUNITY === '1'
  ? { license: readFileSync(new URL('./LICENSE.txt', import.meta.url), 'utf8') } : undefined;
const server = createMarketServer('/var/lib/openmo-skillhub', token, options);
server.listen(47832, '127.0.0.1');
