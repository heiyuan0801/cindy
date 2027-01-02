'use strict';
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const tool = require('./tool.json');

function executable(filename) {
  try {
    fs.accessSync(filename, fs.constants.X_OK);
    return fs.statSync(filename).isFile();
  } catch { return false; }
}

function safeLocation(dir, home) {
  if (!path.isAbsolute(dir)) return false;
  let physical;
  try { physical = fs.realpathSync(dir); } catch { return false; }
  const cwd = process.cwd();
  return [path.resolve(dir), physical].every(folder =>
    !folder.split(path.sep).some(part => part.toLowerCase() === 'node_modules') &&
    path.relative(cwd, folder) !== '' &&
    (cwd === home || path.parse(cwd).root === cwd || !folder.startsWith(cwd + path.sep)));
}

function resolveTool() {
  const home = os.homedir();
  const locations = [
    ...(process.env.PATH || '').split(path.delimiter),
    path.join(home, '.local', 'bin'), path.join(home, '.junie', 'bin'),
    ...(process.platform === 'win32' ? [path.join(home, 'AppData', 'Roaming', 'npm')] :
      ['/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin']),
  ].map(dir => dir.trim().replace(/^"|"$/g, '')).filter(dir => safeLocation(dir, home));
  const search = [...new Set(locations)];
  const searchPath = search.join(path.delimiter);
  for (const dir of search) {
    const binary = path.join(dir, tool.command + (process.platform === 'win32' ? '.exe' : ''));
    if (executable(binary)) return { binary, args: tool.args, searchPath };
    if (process.platform !== 'win32' || !tool.npm) continue;
    const root = path.join(dir, 'node_modules', tool.npm);
    try {
      const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
      if (pkg.name !== tool.npm) continue;
      const entry = path.resolve(root, typeof pkg.bin === 'string' ? pkg.bin : pkg.bin[tool.command]);
      if (!entry.startsWith(root + path.sep) || !/\.[cm]?js$/.test(entry) || !fs.statSync(entry).isFile()) continue;
      const node = locations.map(folder => path.join(folder, 'node.exe')).find(executable);
      if (node) return { binary: node, args: [entry, ...tool.args], searchPath };
    } catch {}
  }
  return null;
}

module.exports = { tool, resolveTool };
