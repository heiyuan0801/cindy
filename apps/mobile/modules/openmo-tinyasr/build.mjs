import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = fileURLToPath(new URL('.', import.meta.url));
const archive = path.join(root, 'vendor/tinyasr-src.tar.gz');
const digest = createHash('sha256').update(readFileSync(archive)).digest('hex');
if (digest !== '104df2d1dbaff94ba7e1ae843dc75801d8137901f49864a04bdbeacca07ce703') throw new Error('TinyASR source mismatch');
const work = path.join(root, '.native', digest);
const dist = path.join(root, 'dist', digest);
const run = (cmd, args) => execFileSync(cmd, args, {
  cwd: work, stdio: 'inherit',
  env: { ...process.env, CARGO_TARGET_DIR: path.join(work, 'target'), IPHONEOS_DEPLOYMENT_TARGET: '16.4' },
});
mkdirSync(work, { recursive: true });
mkdirSync(dist, { recursive: true });
run('tar', ['-xzf', archive]);
copyFileSync(path.join(work, 'include/tinyasr.h'), path.join(root, 'dist/tinyasr.h'));
const build = target => {
  run(process.env.CARGO || 'cargo', ['build', '--offline', '--lib', '--release', '--features', 'c-api', '--target', target]);
  return path.join(work, 'target', target, 'release/libtinyasr.a');
};
const [platform, abis] = process.argv.slice(2);
if (platform === 'ios') {
  const sim = process.arch === 'arm64' ? 'aarch64-apple-ios-sim' : 'x86_64-apple-ios';
  const framework = path.join(dist, 'TinyASR.xcframework');
  if (!existsSync(framework)) {
    const temp = path.join(dist, 'TinyASR-' + process.pid + '.xcframework');
    run('xcodebuild', ['-create-xcframework', '-library', build('aarch64-apple-ios'), '-library', build(sim), '-output', temp]);
    renameSync(temp, framework);
  }
} else if (platform === 'android') {
  const targets = new Map([
    ['arm64-v8a', 'aarch64-linux-android'], ['x86_64', 'x86_64-linux-android'],
    ['armeabi-v7a', 'armv7-linux-androideabi'], ['x86', 'i686-linux-android'],
  ]);
  for (const abi of abis.split(',')) {
    const target = targets.get(abi);
    if (!target) throw new Error('Unknown Android ABI');
    const dir = path.join(root, 'dist/android', abi);
    mkdirSync(dir, { recursive: true });
    copyFileSync(build(target), path.join(dir, 'libtinyasr.a'));
  }
} else {
  throw new Error('Expected ios or android');
}
