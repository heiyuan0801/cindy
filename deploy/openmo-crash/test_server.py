import http.client
import json
import sqlite3
import threading
import time
import unittest
import uuid

from server import ROUTE, KEEP, Store, Server, parse, summary, report


def sample(**overrides):
    return dict({'id': str(uuid.uuid4()), 'hour': int(time.time()) // 3600, 'platform': 'android',
                 'version': '0.2.10', 'osMajor': 15, 'arch': 'arm64', 'reason': 'java_crash',
                 'detail': 'IllegalStateException', 'line': 0, 'column': 0}, **overrides)


class CrashTests(unittest.TestCase):
    def setUp(self):
        self.db = sqlite3.connect(':memory:', check_same_thread=False)
        self.addCleanup(self.db.close)
        self.store = Store(self.db)

    def test_rejects_content_and_invalid_fields(self):
        for fields in [dict(message='private'), dict(token='key'), dict(id=''), dict(osMajor=True),
                       dict(reason='phone'), dict(detail='/private/path'), dict(line=0.5),
                       dict(arch='personal-name'), dict(hour=0), dict(hour=9999999999),
                       dict(version='3.4.5\n'), dict(platform='ios'), dict(column=-1)]:
            with self.subTest(fields=fields):
                self.assertIsNone(parse(sample(**fields), time.time()))

    def test_rollup_retention_and_deduplication(self):
        one = sample()
        for x in [one, one, sample(), sample(version='0.0.0')]:
            self.assertTrue(self.store.insert(parse(x, time.time())))
        self.assertEqual(self.store.count, 3)
        rows = summary(self.db, 7)
        self.assertEqual([x[-2] for x in rows], [2])
        self.assertNotIn(one['id'], report(rows, 7, True))
        self.db.execute('UPDATE crashes SET received = ?', (int(time.time()) - KEEP,))
        self.store.prune()
        self.assertEqual(self.store.count, 0)

    def test_http(self):
        service = Server(('127.0.0.1', 0), self.store)
        self.addCleanup(service.server_close)
        thread = threading.Thread(target=service.serve_forever, daemon=True)
        thread.start()
        self.addCleanup(service.shutdown)

        def post(data, route=ROUTE, mime='application/json'):
            client = http.client.HTTPConnection(*service.server_address, timeout=3)
            client.request('POST', route, json.dumps(data), {'Content-Type': mime})
            response = client.getresponse()
            client.close()
            return response.status

        self.assertEqual(post(sample()), 204)
        self.assertEqual(post(sample(), '/stats'), 404)
        self.assertEqual(post(sample(), mime='text/plain'), 415)
        self.assertEqual(post(sample(path='leak')), 400)
        self.assertEqual(post('X' * 2048), 413)
        self.assertEqual(self.store.count, 1)


if __name__ == '__main__':
    unittest.main()
