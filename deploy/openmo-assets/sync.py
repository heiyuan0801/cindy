import argparse
import concurrent.futures
import gzip
import hashlib
import json
import os
from pathlib import Path
import re
import stat
import subprocess
import tarfile
import tempfile


def require(ok, message):
    if not ok:
        raise ValueError(message)


def digest(stream):
    h = hashlib.sha256()
    while chunk := stream.read(1024 * 1024):
        h.update(chunk)
    return h.hexdigest()


def verify_package(path, files):
    remaining = set(files)
    with tarfile.open(path, 'r:gz') as archive:
        for item in archive:
            if item.isdir():
                continue
            require(item.name in remaining and item.isreg() and not item.issparse(), 'unexpected package member')
            size, checksum, executable = files[item.name]
            require(size == item.size and executable == bool(item.mode & 0o111), 'package metadata mismatch: ' + item.name)
            with archive.extractfile(item) as stream:
                require(checksum == digest(stream), 'package content mismatch: ' + item.name)
            remaining.remove(item.name)
    require(not remaining, 'incomplete package')


def verify(path, asset, components):
    require(not path.is_symlink() and path.stat().st_size == asset['size'], 'size mismatch: ' + asset['file'])
    with path.open('rb') as stream:
        require(digest(stream) == asset['sha256'], 'checksum mismatch: ' + asset['file'])
    if 'binarySha256' in asset:
        with gzip.open(path) as stream:
            require(digest(stream) == asset['binarySha256'], 'executable mismatch: ' + asset['file'])
    if asset['file'] in components:
        verify_package(path, components[asset['file']])


def stage(root, plan, source, asset):
    name = asset['file']
    require(re.fullmatch(r'(?:voice-models/[a-f0-9]{64}\.(?:onnx|txt)|wallpapers/[a-f0-9]{64}\.webp|(?:pi|codex|codex-package)/\d+\.\d+\.\d+/(?:darwin-arm64|darwin-x64|linux-x64|win32-x64)/[a-z0-9.-]+\.gz)', name), 'invalid relative path')
    require(re.fullmatch('[0-9a-f]{64}', asset['sha256']) and 0 < asset['size'] < 536870912, 'bad pin')
    target = root / name
    target.parent.mkdir(parents=True, exist_ok=True)
    require(root in target.resolve().parents and not target.is_symlink(), 'unsafe destination')
    if target.exists():
        verify(target, asset, plan['components'])
    else:
        with tempfile.TemporaryDirectory(dir=root.parent) as tmp:
            download = Path(tmp) / 'file'
            official = plan['origins'].get(name) if source != 'https://relay.openmo.dev/cdn' else None
            if official:
                require(name in plan['components'] and re.fullmatch(r'https://github\.com/openai/codex/releases/download/rust-v\d+\.\d+\.\d+/codex-package-x86_64-(?:pc-windows-msvc|unknown-linux-musl)\.tar\.gz', official), 'invalid upstream')
            redirects = ['--location', '--max-redirs', '4', '--proto-redir', '=https'] if official else []
            subprocess.run(['curl', '-q', *redirects, '--proto', '=https', '--fail', '--silent', '--show-error',
                            '--connect-timeout', '10', '--max-time', '480', '--retry', '2',
                            '--max-filesize', str(asset['size']), '--output', str(download), official or source + '/' + name],
                           check=True, timeout=1500)
            verify(download, asset, plan['components'])
            download.chmod(0o644)
            os.link(download, target)
    print('verified', name, asset['size'], flush=True)
    return name, asset['sha256']


def generate(plan, directory, source):
    root = directory.resolve()
    require(not directory.is_symlink(), 'refuse live symlink')
    root.mkdir(parents=True, exist_ok=True)
    with concurrent.futures.ThreadPoolExecutor(max_workers=3) as pool:
        checks = dict(pool.map(lambda a: stage(root, plan, source, a), plan['assets']))
    require(len(checks) == len(plan['assets']), 'duplicate path')
    def emit(name, body):
        dst = root / name
        require(not dst.is_symlink(), 'unexpected link')
        if dst.exists():
            require(dst.read_text() == body, 'conflicting file: ' + name)
        else:
            with dst.open('x') as f:
                f.write(body)
        checks[name] = hashlib.sha256(body.encode()).hexdigest()
    for platform, row in plan['pins'].items():
        require(platform in ('darwin-arm64', 'darwin-x64', 'linux-x64', 'win32-x64'), 'unknown platform')
        require(all(checks[row[k]['file']] == row[k]['sha256'] for k in ('pi', 'codex', 'codexPackage')), 'missing asset')
        require(row['claudeCode']['url'].startswith('https://downloads.claude.ai/claude-code-releases/'), 'invalid vendor')
        emit('manifest-' + platform + '.json', json.dumps(row, indent=2) + '\n')
    emit('NOTICE.txt', plan['notices'])
    emit('SHA256SUMS.txt', ''.join(f'{sha}  {name}\n' for name, sha in sorted(checks.items())))
    for item in root.rglob('*'):
        mode = item.lstat().st_mode
        require(stat.S_ISDIR(mode) or (stat.S_ISREG(mode) and item.relative_to(root).as_posix() in checks), 'unexpected entry')
    print('release verified', len(checks), checks['SHA256SUMS.txt'], flush=True)


if __name__ == '__main__':
    args = argparse.ArgumentParser()
    args.add_argument('plan', type=Path)
    args.add_argument('directory', type=Path)
    args.add_argument('--origin', choices=['https://hotfix.cindy.app/cindy', 'https://relay.openmo.dev/cdn'], required=True)
    options = args.parse_args()
    os.umask(0o022)
    generate(json.loads(options.plan.read_text()), options.directory, options.origin)
