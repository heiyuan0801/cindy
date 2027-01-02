import argparse
import datetime
import html
import json
import os
import re
import sqlite3
import time
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

ROUTE = '/api/crashes/v1'
STATE = Path(os.environ.get('STATE_DIRECTORY', '/var/lib/openmo-crash'))
MAX_BYTES = 1024
LIMIT = 100000
KEEP = 30 * 86400
SHARED = {'js_render', 'js_uncaught'}
DESKTOP = {'main_exception', 'renderer_crash', 'renderer_oom', 'process_exit', 'abnormal_exit'}
REASONS = {
    'darwin': SHARED | DESKTOP,
    'win32': SHARED | DESKTOP,
    'linux': SHARED | DESKTOP,
    'android': SHARED | {'java_crash', 'native_crash', 'anr', 'low_memory', 'excessive_resource', 'init_failure', 'signaled'},
    'ios': SHARED | {'native_crash'},
}
COLUMNS = ('id', 'hour', 'platform', 'version', 'osMajor', 'arch', 'reason', 'detail', 'line', 'column')
DETAILS = {'unknown', 'Error', 'TypeError', 'ReferenceError', 'SyntaxError', 'RangeError', 'URIError',
           'SIGABRT', 'SIGBUS', 'SIGILL', 'SIGFPE', 'SIGSEGV', 'SIGTRAP', 'SIGKILL', 'SIGTERM',
           'NullPointerException', 'IllegalStateException', 'OutOfMemoryError', 'RuntimeException',
           'SecurityException', 'IllegalArgumentException', 'IndexOutOfBoundsException'}


def parse(data, now):
    if not isinstance(data, dict) or data.keys() != set(COLUMNS):
        return None
    if not all(type(data[k]) is int for k in ('hour', 'osMajor', 'line', 'column')):
        return None
    if not all(type(data[k]) is str for k in ('id', 'platform', 'arch', 'reason', 'version', 'detail')):
        return None
    if not re.fullmatch(r'[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}', data['id']):
        return None
    if not re.fullmatch(r'[0-9]{1,5}\.[0-9]{1,5}\.[0-9]{1,5}', data['version']):
        return None
    if data['reason'] not in REASONS.get(data['platform'], set()) or data['detail'] not in DETAILS:
        return None
    if data['arch'] not in ('x64', 'arm64', 'other') or not 0 <= data['osMajor'] <= 999:
        return None
    if not (int(now - KEEP) // 3600 <= data['hour'] <= int(now + 3600) // 3600):
        return None
    if not all(0 <= data[k] <= 100000000 for k in ('line', 'column')):
        return None
    return tuple(data[k] for k in COLUMNS)


class Store:
    def __init__(self, db):
        self.db = db
        db.execute('PRAGMA secure_delete=ON')
        db.execute('''CREATE TABLE IF NOT EXISTS crashes (
            id TEXT PRIMARY KEY, hour INTEGER NOT NULL, platform TEXT NOT NULL, version TEXT NOT NULL,
            osMajor INTEGER NOT NULL, arch TEXT NOT NULL, reason TEXT NOT NULL, detail TEXT NOT NULL,
            line INTEGER NOT NULL, column INTEGER NOT NULL, received INTEGER NOT NULL
        )''')
        db.execute('CREATE INDEX IF NOT EXISTS by_received ON crashes(received)')
        db.commit()
        self.prune()

    def prune(self):
        with self.db as db:
            db.execute('DELETE FROM crashes WHERE received <= ?', (int(time.time()) - KEEP,))
        self.count = self.db.execute('SELECT COUNT(*) FROM crashes').fetchone()[0]

    def insert(self, row):
        with self.db as db:
            if self.count >= LIMIT and not db.execute('SELECT 1 FROM crashes WHERE id=?', row[:1]).fetchone():
                return False
            result = db.execute('INSERT OR IGNORE INTO crashes VALUES(?,?,?,?,?,?,?,?,?,?,?)', row + (int(time.time()),))
            self.count += result.rowcount
        return True


class Server(HTTPServer):
    def __init__(self, address, store):
        self.store = store
        self.next_prune = time.monotonic() + 3600
        super().__init__(address, Intake)

    def service_actions(self):
        if time.monotonic() >= self.next_prune:
            self.store.prune()
            self.next_prune = time.monotonic() + 3600

    def handle_error(self, request, client_address):
        print('crash intake request failed', flush=True)


class Intake(BaseHTTPRequestHandler):
    timeout = 5

    def log_message(self, *args):
        pass

    def reply(self, status):
        self.send_response_only(status)
        self.send_header('Cache-Control', 'no-store')
        self.send_header('Connection', 'close')
        if status == 503:
            self.send_header('Retry-After', '300')
        if status != 204:
            self.send_header('Content-Length', '0')
        self.end_headers()

    def do_GET(self):
        self.reply(404)

    def do_POST(self):
        if self.path != ROUTE:
            return self.reply(404)
        if self.headers.get_content_type() != 'application/json' or self.headers.get('Content-Encoding'):
            return self.reply(415)
        size = self.headers.get('Content-Length', '')
        if not re.fullmatch('[0-9]{1,4}', size) or not 1 <= int(size) <= MAX_BYTES:
            return self.reply(413)
        try:
            body = self.rfile.read(int(size))
            row = parse(json.loads(body.decode('utf-8')), time.time())
        except (ValueError, RecursionError, TimeoutError):
            row = None
        if row is None:
            return self.reply(400)
        try:
            ok = self.server.store.insert(row)
        except sqlite3.Error:
            ok = False
        self.reply(204 if ok else 503)


def summary(db, days):
    return db.execute('''SELECT platform, version, osMajor, arch, reason, detail, line, column, COUNT(*),
                         MAX(hour) FROM crashes WHERE received>=? AND version!='0.0.0'
                         GROUP BY platform,version,osMajor,arch,reason,detail,line,column
                         ORDER BY COUNT(*) DESC, MAX(hour) DESC LIMIT 200''',
                      (int(time.time()) - days * 86400,)).fetchall()


def report(rows, days, webpage):
    header = ['平台', '版本', '系统主版本', '架构', '类型', '错误类别', '行', '列', '次数', '最近发生时间 (UTC)']
    table = [header] + [[*r[:-1], datetime.datetime.fromtimestamp(r[-1] * 3600, datetime.timezone.utc).strftime('%Y-%m-%d %H:00')] for r in rows]
    if not webpage:
        return '\n'.join('\t'.join(map(str, r)) for r in table)
    cells = ''.join('<tr>' + ''.join(f'<{tag}>{html.escape(str(v))}</{tag}>' for v in row) + '</tr>'
                    for i, row in enumerate(table) for tag in ['th' if i == 0 else 'td'])
    return f'''<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>OpenMo 崩溃统计</title><style>body{{font:16px system-ui;margin:4vw;color-scheme:light dark;color:CanvasText;background:Canvas}}
section{{overflow:auto}}table{{border-collapse:collapse;white-space:nowrap;width:100%;font-variant-numeric:tabular-nums}}
td,th{{text-align:left;border-bottom:1px solid #8886;padding:.75em}}</style><h1>OpenMo 崩溃统计</h1>
<p>近 {days} 天收到的客户端摘要，按次数展示前 200 组。记录来自匿名客户端，次数不代表用户数。行列为 0 表示未知。</p>
<section><table>{cells}</table></section><p>{'' if rows else '尚无正式客户端报告。'}</p></html>'''


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('mode', choices=['serve', 'report', 'html'])
    parser.add_argument('--days', type=int, default=7)
    args = parser.parse_args()
    database = STATE / 'crashes.sqlite3'
    if args.mode == 'serve':
        os.umask(0o077)
        Server(('127.0.0.1', 47831), Store(sqlite3.connect(database))).serve_forever()
    else:
        if not 1 <= args.days <= 30:
            parser.error('days must be 1..30')
        db = sqlite3.connect(database.as_uri() + '?mode=ro', uri=True)
        print(report(summary(db, args.days), args.days, args.mode == 'html'))


if __name__ == '__main__':
    main()
