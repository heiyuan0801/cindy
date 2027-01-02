import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';
import { validateGhostManifest } from '@cindy/plugin-protocol';
import tools from '../../apps/desktop/src/shared/openmoCodingTools.json' with { type: 'json' };

const here = path.dirname(fileURLToPath(import.meta.url));
const read = name => readFile(path.join(here, name), 'utf8');
const json = value => JSON.stringify(value, null, 2) + '\n';

export async function generate(destination) {
  await mkdir(destination, { recursive: true });
  const dirs = [];
  for (const tool of tools) {
    const id = 'openmo-' + tool.id + '-acp';
    const description = 'Use your installed ' + tool.name + ' CLI to edit files and run commands in a local project.';
    const zh = '通过本机的 ' + tool.name + ' 账号，在当前项目中编辑文件和运行命令。';
    const manifest = {
      schemaVersion: 3, id, version: '0.1.0', name: tool.name, description,
      minCindyVersion: '0.2.12', locales: { en: 'locales/en.json', 'zh-CN': 'locales/zh-CN.json' },
      entry: 'main.js', launch: 'resident', settingsHtml: 'settings.html',
      node: { entry: 'worker.cjs', protocol: 'json-rpc-stdio', lifecycle: 'on-demand', idleTimeoutSeconds: 30,
        entries: ['launcher.cjs'] },
      harnesses: [{ id: tool.id, name: tool.name, description, protocol: 'acp', entry: 'launcher.cjs',
        locales: { 'zh-CN': { name: tool.name, description: zh } } }],
    };
    const result = validateGhostManifest(manifest);
    if (!result.ok) throw new Error(id + ': ' + result.reason);
    const dir = path.join(destination, id);
    await mkdir(dir);
    await mkdir(path.join(dir, 'locales'));
    const files = new Map([
      ['ghost.json', json(manifest)], ['tool.json', json(tool)],
      ['locales/en.json', json({ name: tool.name, description })], ['locales/zh-CN.json', json({ name: tool.name, description: zh })],
      ['main.js', 'globalThis.openMoCodingTool = ' + JSON.stringify(tool) + ';\n' + await read('main.js')],
    ]);
    for (const source of ['launcher.cjs', 'cli.cjs', 'worker.cjs', 'settings.html']) files.set(source, await read(source));
    for (const [file, contents] of files) await writeFile(path.join(dir, file), contents, { flag: 'wx' });
    dirs.push(dir);
  }
  return dirs;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (!process.argv[2]) throw new Error('Supply an empty output directory');
  for (const dir of await generate(path.resolve(process.argv[2]))) process.stdout.write(dir + '\n');
}
