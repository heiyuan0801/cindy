'use strict';
const { spawn } = require('node:child_process');
const { tool, resolveTool } = require('./cli.cjs');

function fail(message) {
  process.stderr.write(tool.name + ': ' + message + '\n');
  process.exitCode = 1;
  setImmediate(() => process.exit(1));
}

function start() {
  if (process.argv.slice(2).some(arg => arg.startsWith('--cindy-'))) {
    fail('Only standard local project sessions are supported.');
    return;
  }
  const program = resolveTool();
  if (!program) {
    fail('Install ' + tool.command + ' on PATH and sign in using ' + tool.login);
    return;
  }
  const env = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (!/^(?:CINDY_|OPENMO_|ELECTRON_|NODE_OPTIONS$|NODE_PATH$|GH_TOKEN$|GITHUB_TOKEN$|COPILOT_GITHUB_TOKEN$|AUGMENT_SESSION_AUTH$|.*_API_KEY$)/i.test(key))
      env[key] = value;
  }
  env.PATH = program.searchPath;
  const child = spawn(program.binary, program.args, {
    cwd: process.cwd(), env, stdio: ['pipe', 'pipe', 'ignore'], shell: false, windowsHide: true,
  });
  let stopped = false;
  function stop() {
    if (stopped) return;
    stopped = true;
    child.stdin.end();
    child.kill();
    setTimeout(() => {
      if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
    }, 2500).unref();
  }
  process.once('SIGTERM', stop);
  process.once('SIGINT', stop);
  process.stdout.on('error', stop);
  child.stdin.on('error', stop);
  child.on('error', () => fail('Could not launch the installed CLI.'));
  child.on('close', code => {
    process.stdin.unpipe(child.stdin);
    process.stdin.pause();
    if (!stopped && code !== 0) fail('Check the CLI version and sign in using ' + tool.login);
    else setImmediate(() => process.exit(0));
  });
  process.stdin.pipe(child.stdin);
  child.stdout.pipe(process.stdout, { end: false });
  process.stdin.once('end', () => setTimeout(stop, 1500).unref());
}
start();
