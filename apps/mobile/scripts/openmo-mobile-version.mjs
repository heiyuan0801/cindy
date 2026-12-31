import { appendFileSync } from 'node:fs';
import { versionInputs } from './lib/openmo-mobile-release.mjs';

const { version, build } = versionInputs(process.env);
appendFileSync(process.env.GITHUB_OUTPUT, 'version=' + version + '\nbuild=' + build + '\n');
