import hashlib
import json
import sys
from pathlib import Path
from urllib.request import HTTPRedirectHandler, build_opener, Request
from urllib.error import HTTPError

from sync import digest, require

BASE = 'https://relay.openmo.dev/cdn/'


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


def verify_release(plan, expected):
    client = build_opener(NoRedirect)

    def get(path, **headers):
        return client.open(Request(BASE + path, headers=headers), timeout=90)

    with get('SHA256SUMS.txt') as res:
        checks = res.read(16384)
        require(hashlib.sha256(checks).hexdigest() == expected, 'release digest mismatch')
    sums = {row[66:]: row[:64] for row in checks.decode().splitlines()}
    assets = {item['file']: item for item in plan['assets']}
    manifests = {'manifest-' + platform + '.json': row for platform, row in plan['pins'].items()}
    require(set(sums) == assets.keys() | manifests.keys() | {'NOTICE.txt'}, 'unexpected release')
    for path, sha in sums.items():
        with get(path) as res:
            require(res.status == 200 and res.geturl() == BASE + path, 'redirect or request failure')
            cache = res.headers.get('Cache-Control', '')
            if path in assets:
                item = assets[path]
                require(sha == item['sha256'] and int(res.headers['Content-Length']) == item['size'], path)
                require('immutable' in cache and digest(res) == sha, path)
            else:
                data = res.read(1024 * 1024)
                require(cache == 'no-cache' and hashlib.sha256(data).hexdigest() == sha, path)
                if path in manifests:
                    require(json.loads(data) == manifests[path], path)
                else:
                    require(data.decode() == plan['notices'], path)
            print(res.status, sha, path, flush=True)
    with get(next(iter(assets)), Range='bytes=0-9') as res:
        require(res.status == 206 and len(res.read(11)) == 10, 'range download failed')
    for path in ['', 'voice-models/', 'missing.bin']:
        try:
            with get(path):
                raise ValueError('unexpected response for ' + path)
        except HTTPError as e:
            require(e.code in (403, 404), path)
            print(e.code, BASE + path)
    print('verified', len(sums) + 1, 'objects and range requests')


if __name__ == '__main__':
    verify_release(json.loads(Path(sys.argv[1]).read_text()), sys.argv[2])
