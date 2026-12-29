"""Pair the current browser with the Windows local Codex gateway."""
import http.server
import os
import secrets
from pathlib import Path
import time
import webbrowser


DATA_DIR = Path(os.environ.get("LOCAL_CODEX_DATA_DIR", Path.home() / "AppData" / "Local" / "Stellarsue" / "LocalCodex"))
PREFIX = "/auth/local-codex/"
PUBLIC_ORIGIN = os.environ.get("LOCAL_CODEX_PUBLIC_ORIGIN", "http://localhost:3000").rstrip("/")


class Pair(http.server.BaseHTTPRequestHandler):
    def log_message(self, *_args):
        pass

    def do_GET(self):
        if self.path != self.server.ticket:
            self.send_error(404)
            return
        self.send_response(303)
        self.send_header(
            "Set-Cookie",
            f"multica_codex_device={self.server.device_key}; HttpOnly; SameSite=Strict; Path={PREFIX}; Max-Age=2592000",
        )
        self.send_header("Cache-Control", "no-store")
        self.send_header("Location", self.server.public_origin + PREFIX)
        self.end_headers()
        self.server.paired = True


def main():
    key_path = DATA_DIR / "device.key"
    if not key_path.exists():
        raise SystemExit("找不到 device.key，请先运行 install-reader.ps1。")
    device_key = key_path.read_text(encoding="ascii").strip()
    if len(device_key) != 64 or any(c not in "0123456789abcdef" for c in device_key):
        raise SystemExit("本机授权密钥格式错误。")
    ticket = "/" + secrets.token_urlsafe(32)
    with http.server.HTTPServer(("127.0.0.1", 0), Pair) as server:
        server.timeout = 1
        server.ticket = ticket
        server.device_key = device_key
        server.public_origin = PUBLIC_ORIGIN
        server.paired = False
        url = f"http://localhost:{server.server_port}{ticket}"
        webbrowser.open(url)
        deadline = time.monotonic() + 50
        while not server.paired and time.monotonic() < deadline:
            server.handle_request()
        if not server.paired:
            raise SystemExit("浏览器未完成授权，请重试。")
    print("已为当前浏览器授权，有效期 30 天。")


if __name__ == "__main__":
    main()
