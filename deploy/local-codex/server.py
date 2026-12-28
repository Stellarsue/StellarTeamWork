"""Loopback-only local reader for the authenticated Multica gateway."""
from hmac import compare_digest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
from threading import BoundedSemaphore
from reader import Reader

reader = Reader(Path.home() / ".codex")
key = Path(__file__).with_name("reader.key").read_text().strip()
if len(key) != 64:
    raise SystemExit("Invalid reader configuration")
search_slot = BoundedSemaphore(1)
assets = {"/": ("index.html", "text/html"), "/app.js": ("app.js", "text/javascript"),
          "/app.css": ("app.css", "text/css")}


class Handler(BaseHTTPRequestHandler):
    def authorized(self):
        return compare_digest(self.headers.get("Authorization", "").encode(), ("Bearer " + key).encode())

    def log_message(self, *args):
        # URLs, search terms, project names and transcript content are private.
        pass

    def reply(self, status, data, kind="application/json"):
        body = data if isinstance(data, bytes) else json.dumps(data, ensure_ascii=False).encode()
        self.send_response(status)
        self.send_header("Content-Type", kind + "; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        try:
            self.wfile.write(body)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def do_GET(self):
        if not self.authorized():
            return self.reply(403, {})
        if self.path not in assets:
            return self.reply(404, {})
        name, kind = assets[self.path]
        self.reply(200, Path(__file__).with_name(name).read_bytes(), kind)

    def do_POST(self):
        if not self.authorized():
            return self.reply(403, {})
        try:
            length = int(self.headers.get("Content-Length", 0))
            if not 0 < length <= 4096:
                return self.reply(400, {})
            body = json.loads(self.rfile.read(length))
            if not isinstance(body, dict):
                return self.reply(400, {})
        except ValueError:
            return self.reply(400, {})
        try:
            if self.path == "/index":
                data = reader.index()
            elif self.path == "/thread" and isinstance(body.get("id"), str):
                data = reader.thread(body["id"])
            elif self.path == "/changes" and isinstance(body.get("id"), str):
                data = reader.changes(body["id"])
            elif self.path == "/search" and isinstance(body.get("query"), str) and 0 < len(body["query"].strip()) <= 160:
                if not search_slot.acquire(blocking=False):
                    return self.reply(429, {})
                try:
                    data = reader.search(body["query"].strip(), body.get("progress") is True)
                finally:
                    search_slot.release()
            else:
                return self.reply(400, {})
        except KeyError:
            return self.reply(404, {})
        except Exception as exc:
            print("Local index unavailable:", type(exc).__name__, flush=True)
            return self.reply(503, {})
        self.reply(200, data)


if __name__ == "__main__":
    ThreadingHTTPServer(("127.0.0.1", 47361), Handler).serve_forever()
