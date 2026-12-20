#!/usr/bin/env python3
"""Authorize the default browser for the personal local Codex reader on macOS."""
import secrets
import subprocess
import time
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
PREFIX = "/auth/local-codex/"
key = next(x.split("=", 1)[1].strip() for x in (ROOT / ".env").read_text().splitlines()
           if x.startswith("LOCAL_CODEX_DEVICE_KEY="))
if len(key) != 64 or not all(c in "0123456789abcdef" for c in key):
    raise SystemExit("本机授权配置不完整。")
ticket = "/" + secrets.token_urlsafe(32)


class Pair(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_GET(self):
        if self.headers.get("Host") != host or self.path != ticket:
            self.send_error(404)
            return
        # Keep the persistent key out of URLs, local storage, JS and command-line arguments.
        self.send_response(303)
        self.send_header("Set-Cookie", f"multica_codex_device={key}; HttpOnly; SameSite=Strict; Path={PREFIX}; Max-Age=2592000")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("Location", "http://localhost:3000" + PREFIX)
        self.end_headers()
        self.server.paired = True


with HTTPServer(("127.0.0.1", 0), Pair) as server:
    server.timeout = 1
    server.paired = False
    host = f"localhost:{server.server_port}"
    subprocess.run(["/usr/bin/open", "http://" + host + ticket], check=True)
    deadline = time.monotonic() + 50
    while not server.paired and time.monotonic() < deadline:
        server.handle_request()
    if not server.paired:
        raise SystemExit("未连接到默认浏览器，请重试。")
    print("已为默认浏览器授权，有效期 30 天。")
