import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';

const { openMoPods } = createRequire(import.meta.url)('../../plugins/with-onnxruntime-pod-mirror.js');
const upstream = 'https://download.onnxruntime.ai';

function fetchZip(url, output) {
  execFileSync('/usr/bin/curl', [
    '-q', '--proto', '=https', '--proto-redir', '=https', '--fail', '--location',
    '--silent', '--show-error', '--connect-timeout', '10', '--max-time', '120',
    '--max-filesize', '134217728', '--output', output, url,
  ], { stdio: 'ignore' });
}

export function downloadVerifiedPod(pod, archive, download = fetchZip) {
  const errors = [];
  for (const base of [upstream, ...openMoPods.mirrors]) {
    const url = base + '/' + pod.archive;
    const host = new URL(url).hostname;
    rmSync(archive, { force: true });
    try {
      download(url, archive);
      const hash = createHash('sha256').update(readFileSync(archive)).digest('hex');
      if (hash === pod.sha256) return host;
      errors.push(host + ' (SHA-256 mismatch)');
    } catch {
      errors.push(host + ' (download failed)');
    }
  }
  rmSync(archive, { force: true });
  throw new Error('No verified archive for ' + pod.name + ': ' + errors.join(', '));
}

export function prepareOpenMoPods(root, download = fetchZip) {
  const ios = join(root, 'ios');
  const podfile = join(ios, 'Podfile');
  const patched = openMoPods.patchPodfile(readFileSync(podfile, 'utf8'));
  const specs = openMoPods.getSpecs(root);
  const target = join(ios, 'OpenMoPods');
  const marker = '.openmo-generated';
  if (existsSync(target) && !existsSync(join(target, marker))) {
    throw new Error('OpenMoPods already exists outside the generated build');
  }
  const staging = mkdtempSync(join(ios, '.openmo-pods-'));
  try {
    for (const pod of specs) {
      const archive = join(staging, pod.archive);
      const host = downloadVerifiedPod(pod, archive, download);
      console.log('Verified ' + pod.archive + ' from ' + host);
      const dir = join(staging, pod.name);
      mkdirSync(dir);
      execFileSync('/usr/bin/unzip', ['-q', archive, '-d', dir]);
      rmSync(archive);
      const spec = { ...pod.spec, source: { http: upstream + '/' + pod.archive, sha256: pod.sha256 } };
      writeFileSync(join(dir, pod.name + '.podspec.json'), JSON.stringify(spec, null, 2) + '\n');
    }
    writeFileSync(join(staging, marker), '');
    if (existsSync(target)) rmSync(target, { recursive: true });
    renameSync(staging, target);
    writeFileSync(podfile, patched);
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
}
