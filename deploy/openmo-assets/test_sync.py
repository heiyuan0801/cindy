import hashlib
import io
import tarfile
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from sync import generate, verify, verify_package


class MirrorTest(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name)
        self.archive = self.root / 'package.tar.gz'
        self.blob = b'example'
        self.sha = hashlib.sha256(self.blob).hexdigest()
        self.member = 'bin/codex'
        self.files = {self.member: [len(self.blob), self.sha, True]}

    def pack(self, *names):
        with tarfile.open(self.archive, 'w:gz') as package:
            for name in names:
                info = tarfile.TarInfo(name)
                info.size = len(self.blob)
                info.mode = 0o755
                package.addfile(info, io.BytesIO(self.blob))

    def test_content_mode_and_members(self):
        self.pack(self.member)
        verify_package(self.archive, self.files)
        for entry in ([7, '0' * 64, True], [8, self.sha, True], [7, self.sha, False]):
            with self.assertRaises(ValueError):
                verify_package(self.archive, {self.member: entry})
        for names in ((), (self.member, self.member), ('../other',), (self.member, 'bin/extra')):
            self.pack(*names)
            with self.assertRaises(ValueError):
                verify_package(self.archive, self.files)

    def test_staged_bytes_cannot_be_replaced_by_a_link_or_same_size_change(self):
        file = self.root / 'model'
        asset = {'file': 'model', 'size': 7, 'sha256': self.sha}
        file.write_bytes(self.blob)
        verify(file, asset, {})
        alias = self.root / 'alias'
        alias.symlink_to(file)
        with self.assertRaises(ValueError):
            verify(alias, asset, {})
        file.write_bytes(b'changed')
        with self.assertRaises(ValueError):
            verify(file, asset, {})

    @patch('sync.subprocess.run')
    def test_unexpected_origin_and_outside_destinations_are_rejected_before_network(self, run):
        for name in ['../file.gz', '/tmp/unexpected', 'codex-package/1.2.3/linux-x64/codex-package.dist.tar.gz']:
            plan = {'assets': [{'file': name, 'size': 7, 'sha256': self.sha}],
                    'components': {name: self.files}, 'origins': {name: 'https://other.example/asset'}}
            with self.assertRaises(ValueError):
                generate(plan, self.root, 'https://hotfix.cindy.app/cindy')
        run.assert_not_called()

    def test_no_extras_or_changes_on_a_repeated_run(self):
        plan = {'assets': [], 'pins': {}, 'notices': 'fixture'}
        generate(plan, self.root, 'https://relay.openmo.dev/cdn')
        generate(plan, self.root, 'https://relay.openmo.dev/cdn')
        with self.assertRaises(ValueError):
            generate({**plan, 'notices': 'other'}, self.root, 'https://relay.openmo.dev/cdn')
        (self.root / '.backup').write_bytes(self.blob)
        with self.assertRaises(ValueError):
            generate(plan, self.root, 'https://relay.openmo.dev/cdn')


if __name__ == '__main__':
    unittest.main()
