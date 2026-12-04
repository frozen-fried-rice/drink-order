#!/usr/bin/env python3
"""開発用サーバー。Google にデプロイしなくても、手元で画面とスクリプトを一緒に試せる。

  python3 test/dev-server.py
    画面        http://localhost:8732/index.html
    スクリプト  http://localhost:8733/exec   ← 幹事画面の「ウェブアプリのURL」に入れる

gas/Code.gs を Mac 標準の JavaScript エンジンでそのまま動かす（Apps Script の代役は test/gas-mock.js）。
本番と同じく、画面とスクリプトは別のオリジンに置いている。回答はこのサーバーを止めると消える。
"""
import json, os, subprocess, sys, tempfile, threading, time
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler, BaseHTTPRequestHandler
from urllib.parse import urlparse, parse_qsl

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
JSC = '/System/Library/Frameworks/JavaScriptCore.framework/Versions/A/Helpers/jsc'
WORK = tempfile.mkdtemp(prefix='drink-order-dev-')
STATE = os.path.join(WORK, 'state.json')
LOCK = threading.Lock()
DELAY = float(os.environ.get('DELAY', '0'))      # 応答を遅らせる秒数（本番の遅さを試す）
open(STATE, 'w').close()


def run_script(method, params, body):
    with LOCK:
        req = os.path.join(WORK, 'request.json')
        with open(req, 'w', encoding='utf-8') as f:
            json.dump({'method': method, 'params': params, 'body': body}, f, ensure_ascii=False)
        out = subprocess.run([JSC, 'test/gas-mock.js', 'gas/Code.gs', 'test/dev-runner.js', '--', STATE, req],
                             cwd=ROOT, capture_output=True, text=True, encoding='utf-8')
        if out.returncode != 0:
            raise RuntimeError(out.stderr or out.stdout)
        result = json.loads(out.stdout)
        with open(STATE, 'w', encoding='utf-8') as f:
            f.write(result['state'])
        return result['content']


class Api(BaseHTTPRequestHandler):
    def _send(self, status, text):
        data = text.encode('utf-8')
        self.send_response(status)
        self.send_header('Content-Type', 'application/json; charset=utf-8')
        self.send_header('Access-Control-Allow-Origin', '*')
        self.send_header('Content-Length', str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def _handle(self, method):
        url = urlparse(self.path)
        if url.path != '/exec':
            return self._send(404, '{"ok":false,"error":"not_found"}')
        body = ''
        if method == 'POST':
            body = self.rfile.read(int(self.headers.get('Content-Length') or 0)).decode('utf-8')
        if DELAY:
            time.sleep(DELAY)
        try:
            self._send(200, run_script(method, dict(parse_qsl(url.query)), body))
        except Exception as err:  # Apps Script が落ちたときは JSON でない応答になる。それを再現する
            sys.stderr.write('script error: %s\n' % err)
            data = b'<html>error</html>'
            self.send_response(200)
            self.send_header('Content-Type', 'text/html')
            self.send_header('Access-Control-Allow-Origin', '*')
            self.send_header('Content-Length', str(len(data)))
            self.end_headers()
            self.wfile.write(data)

    def do_GET(self):
        self._handle('GET')

    def do_POST(self):
        self._handle('POST')

    def do_OPTIONS(self):
        # Apps Script は事前確認（プリフライト）に応えない。JSON 形式で送ると本番で失敗するので、ここでも失敗させる
        self.send_response(405)
        self.end_headers()

    def log_message(self, *args):
        pass


class Static(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=ROOT, **kwargs)

    def end_headers(self):
        self.send_header('Cache-Control', 'no-store')
        super().end_headers()

    def log_message(self, *args):
        pass


if __name__ == '__main__':
    api = ThreadingHTTPServer(('127.0.0.1', 8733), Api)
    web = ThreadingHTTPServer(('127.0.0.1', 8732), Static)
    threading.Thread(target=api.serve_forever, daemon=True).start()
    print('画面        http://localhost:8732/index.html')
    print('スクリプト  http://localhost:8733/exec')
    print('止めるときは Ctrl+C')
    try:
        web.serve_forever()
    except KeyboardInterrupt:
        pass
