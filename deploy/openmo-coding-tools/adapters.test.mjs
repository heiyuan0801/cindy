import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { once } from 'node:events';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { promisify } from 'node:util';
import vm from 'node:vm';
import test from 'node:test';
import JSZip from 'jszip';
import { generate } from './build.mjs';
import tools from '../../apps/desktop/src/shared/openmoCodingTools.json' with { type: 'json' };

async function prepare(t) {
  const root = await mkdtemp(path.join(tmpdir(), 'openmo-acp-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const bin = path.join(root, 'bin');
  const cwd = path.join(root, 'test project');
  await mkdir(bin);
  await mkdir(cwd);
  const dirs = await generate(path.join(root,'src'));
  const env = { HOME: root, PATH: bin, CINDY_HOST_MODEL_PROXY_TOKEN: 'test-only', GH_TOKEN: 'not-a-credential' };
  return { bin, cwd, dirs, env };
}

test('the four bundled archives contain exactly the approved source entries and local-only permissions', async t => {
  const { dirs } = await prepare(t);
  assert.equal(dirs.length, 4);
  for (const dir of dirs) {
    const id = path.basename(dir);
    const bytes = await readFile(new URL('../../apps/desktop/resources/dist/openmo-coding-tools/' + id + '.cindy', import.meta.url));
    const zip = await JSZip.loadAsync(bytes, { checkCRC32: true });
    assert.deepEqual(Object.keys(zip.files).sort(),
      ['cli.cjs','ghost.json','launcher.cjs','locales/en.json','locales/zh-CN.json','main.js','settings.html','tool.json','worker.cjs']);
    for (const file of Object.keys(zip.files)) {
      assert.deepEqual(await zip.file(file).async('nodebuffer'), await readFile(path.join(dir, file)));
    }
    const manifest = JSON.parse(await zip.file('ghost.json').async('text'));
    assert.equal(manifest.id, id);
    assert.equal(manifest.harnesses[0].protocol, 'acp');
    assert.equal(manifest.network, undefined);
    assert.equal(manifest.node.inheritEnv, undefined);
    assert.equal(manifest.harnesses[0].hostModelRouting, undefined);
    assert.deepEqual(manifest.node.entries, [manifest.harnesses[0].entry]);
  }
});

test('reports availability, responds to refresh and never claims to have authenticated', async t => {
  const { dirs } = await prepare(t);
  for (const dir of dirs) {
    let found = false;
    let refresh;
    const calls = [];
    const posted = [];
    const controls = new Map();
    const document = {
      documentElement: { lang: 'zh-CN' },
      getElementById(id) {
        if (!controls.has(id)) controls.set(id, { addEventListener() {} });
        return controls.get(id);
      },
    };
    vm.runInNewContext(await readFile(path.join(dir, 'main.js'), 'utf8'), {
      document,
      cindy: {
        node: { request: async r => { calls.push(r.method); return { ok: true, result: { available: found } }; } },
        onHostMessage: fn => { refresh = fn; },
      },
      fetch: async (route, options) => {
        assert.equal(route, '/harnesses');
        assert.equal(options.method, 'PUT');
        posted.push(JSON.parse(options.body).harnesses[0]);
        return { ok: true };
      },
    });
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(posted[0].reason, 'not-installed');
    found = true;
    refresh({ type: 'harnesses-refresh-requested' });
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(calls, ['coding/status', 'coding/status']);
    assert.deepEqual(posted[1], { available: true, id: posted[0].id });
    assert.match(controls.get('status').textContent, /确认账号/);
    assert.match(controls.get('login').textContent, /^[a-z]/);
  }
});

test('a GUI launch can find the Node interpreter alongside an installed CLI without loading project executables', async t => {
  const { env, cwd, dirs } = await prepare(t);
  const local = path.join(env.HOME, '.local', 'bin');
  await mkdir(local, { recursive: true });
  const cli = path.join(local, 'copilot');
  const launch = path.join(dirs[0], 'launcher.cjs');
  env.PATH = [cwd, '.', path.join(cwd, 'node_modules', '.bin')].join(path.delimiter);
  if (process.platform === 'win32') {
    await writeFile(cli + '.exe', await readFile(process.execPath));
    const worker = spawn(process.execPath, [path.join(dirs[0], 'worker.cjs')], { cwd, env });
    worker.stdin.end('{"id":1,"method":"coding/status"}\n');
    const [status] = await once(createInterface({ input: worker.stdout }), 'line');
    assert.equal(JSON.parse(status).result.available, true);
    return;
  }
  await symlink(process.execPath, path.join(local, 'node'));
  await writeFile(path.join(cwd, 'node'), '#!/bin/sh\nexit 99\n', { mode: 0o700 });
  await writeFile(cli, '#!/usr/bin/env node\nprocess.stdout.write(JSON.stringify(process.env.PATH.split(":")))\n', { mode: 0o700 });
  const result = await promisify(execFile)(process.execPath, [launch], { cwd, env, timeout: 5000 });
  const search = JSON.parse(result.stdout);
  assert.equal(search[0], local);
  assert.equal(search.includes(cwd), false);
  assert.equal(search.includes('.'), false);
  assert.equal(search.some(folder => folder.includes('node_modules')), false);
});

for (const [index, tool] of tools.entries()) {
  test(tool.name + ' relays ACP to a fixed executable in the selected project', { timeout: 20000 }, async t => {
    const { bin, dirs, cwd, env } = await prepare(t);
    const entry = path.join(dirs[index], 'launcher.cjs');
    const restricted = ['--cindy-remote-workspace','--cindy-guest-workspace','--cindy-host-tools-only'];
    for (const flag of restricted) {
      await assert.rejects(promisify(execFile)(process.execPath, [entry, flag], { cwd, env }), /Only standard local/);
    }
    const shim = [
      '#!' + process.execPath,
      'const readline = require("node:readline");',
      'const lines = readline.createInterface({ input: process.stdin });',
      'lines.on("line", line => {',
      '  const msg = JSON.parse(line);',
      '  process.stdout.write(JSON.stringify({jsonrpc: "2.0", id: msg.id, result: {method: msg.method, args: process.argv.slice(2),',
      '    cwd: process.cwd(), leaked: !!(process.env.CINDY_HOST_MODEL_PROXY_TOKEN || process.env.GH_TOKEN) }}) + "\\n");',
      '});',
    ].join('\n');
    if (process.platform === 'win32') {
      await writeFile(path.join(bin, tool.command + '.exe'), await readFile(process.execPath));
      const worker = spawn(process.execPath, [path.join(dirs[index], 'worker.cjs')], { cwd, env });
      worker.stdin.end('{"id":1,"method":"coding/status"}\n');
      const [line] = await once(createInterface({ input: worker.stdout }), 'line');
      assert.equal(JSON.parse(line).result.available, true);
      return;
    }
    await writeFile(path.join(bin, tool.command), shim, { mode: 0o700 });
    const worker = spawn(process.execPath, [path.join(dirs[index], 'worker.cjs')], { cwd, env });
    worker.stdin.end('{"id":1,"method":"coding/status"}\n');
    const [status] = await once(createInterface({ input: worker.stdout }), 'line');
    assert.equal(JSON.parse(status).result.available, true);
    const child = spawn(process.execPath, [entry], { cwd, env });
    t.after(() => child.kill());
    const closed = once(child, 'exit');
    const output = createInterface({ input: child.stdout });
    for (const [id, method] of ['initialize','session/new','session/prompt','session/cancel'].entries()) {
      const message = { jsonrpc: '2.0', id, method };
      child.stdin.write(JSON.stringify(message) + '\n');
      const [line] = await once(output, 'line');
      const reply = JSON.parse(line);
      assert.equal(reply.id, id);
      assert.equal(reply.result.method, method);
      assert.equal(reply.result.leaked, false);
      assert.equal(path.basename(reply.result.cwd), 'test project');
      assert.deepEqual(reply.result.args, tool.args);
    }
    child.stdin.end();
    assert.equal((await closed)[0], 0);
  });
}
