#!/usr/bin/env python3
"""Single-file local Codex agent.

The agent combines the read-only Codex reader and the loopback gateway. A
release build turns this file plus ``reader.py`` into one platform binary with
PyInstaller, so users do not need Go, Python, a second service, or generated
reader keys on their machines.
"""

import importlib.util
import json
import os
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import sys
from urllib.error import HTTPError, URLError
from urllib.request import Request, ProxyHandler, build_opener


def load_reader():
    """Load the bundled reader module in source and PyInstaller builds."""
    bundled = Path(__file__).with_name("reader.py")
    if not bundled.exists():
        bundled = Path(__file__).resolve().parents[1] / "local-codex" / "reader.py"
    spec = importlib.util.spec_from_file_location("multica_local_codex_reader", bundled)
    if spec is None or spec.loader is None:
        raise RuntimeError(f"Local Codex reader is missing: {bundled}")
    module = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = module
    spec.loader.exec_module(module)
    return module.Reader


Reader = load_reader()

READER_DIRECTORY = Path(os.environ.get("LOCAL_CODEX_DIRECTORY", str(Path.home() / ".codex"))).expanduser()
BACKEND_URL = os.environ.get("LOCAL_CODEX_BACKEND_URL", "").rstrip("/")
PUBLIC_ORIGIN = os.environ.get("LOCAL_CODEX_PUBLIC_ORIGIN", "").rstrip("/")
GATEWAY_ADDR = os.environ.get("LOCAL_CODEX_GATEWAY_ADDR", "127.0.0.1:47362")
BRIDGE_HTML = """<!doctype html>
<meta charset="utf-8">
<title>Stellarsue</title>
<style>html,body{width:1px;height:1px;margin:0;overflow:hidden;background:transparent}</style>
<script>
(() => {
  const expectedOrigin = __PUBLIC_ORIGIN__;
  const routes = new Set(["index", "search", "thread", "changes"]);
  const targetOrigin = expectedOrigin || "*";
  const owner = window.opener || window.parent;
  try {
    if (window.opener) {
      window.resizeTo(1, 1);
      window.moveTo(-10000, -10000);
    }
  } catch {}
  const send = (message, origin) => owner.postMessage(message, origin);
  window.addEventListener("message", async (event) => {
    if (event.source !== owner) return;
    if (expectedOrigin && event.origin !== expectedOrigin) return;
    const data = event.data;
    if (!data || data.type !== "multica-local-codex-request" ||
        typeof data.id !== "string" || typeof data.token !== "string" ||
        !routes.has(data.route)) return;
    try {
      const response = await fetch("/auth/local-codex/" + data.route, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Multica-Local": "1",
          "Authorization": "Bearer " + data.token,
        },
        body: JSON.stringify(data.body && typeof data.body === "object" ? data.body : {}),
      });
      send({
        type: "multica-local-codex-response",
        id: data.id,
        status: response.status,
        body: await response.text(),
      }, event.origin || targetOrigin);
    } catch (error) {
      send({
        type: "multica-local-codex-response",
        id: data.id,
        status: 0,
        error: String(error),
      }, event.origin || targetOrigin);
    }
  });
  send({type: "multica-local-codex-ready"}, targetOrigin);
})();
</script>"""


def opener():
    return build_opener(ProxyHandler({}))


def allowed_origin(origin, host):
    if not origin:
        return True
    allowed = {
        PUBLIC_ORIGIN,
        f"http://{host}",
        f"https://{host}",
        "http://localhost:3000",
        "http://127.0.0.1:3000",
    }
    return origin in allowed


def backend_authenticated(authorization):
    if not BACKEND_URL or not authorization:
        return False
    request = Request(
        f"{BACKEND_URL}/api/me",
        headers={"Authorization": authorization},
        method="GET",
    )
    try:
        with opener().open(request, timeout=10) as response:
            return response.status == 200
    except (HTTPError, URLError, OSError):
        return False


def bridge_html():
    return BRIDGE_HTML.replace("__PUBLIC_ORIGIN__", json.dumps(PUBLIC_ORIGIN))


class AgentHandler(BaseHTTPRequestHandler):
    def log_message(self, *_args):
        # URLs, search terms, project names and transcript content are private.
        pass

    def send_bytes(self, status, body, content_type="application/json"):
        self.send_response(status)
        origin = self.headers.get("Origin", "")
        if allowed_origin(origin, self.headers.get("Host", "")):
            self.send_cors_headers(origin)
        self.send_header("Content-Type", content_type + "; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()
        try:
            self.wfile.write(body)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def send_cors_headers(self, origin):
        if origin:
            self.send_header("Access-Control-Allow-Origin", origin)
            self.send_header("Access-Control-Allow-Headers", "Authorization, Content-Type, X-Multica-Local")
            self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
            self.send_header("Access-Control-Allow-Private-Network", "true")
            self.send_header("Vary", "Origin")

    def do_OPTIONS(self):
        origin = self.headers.get("Origin", "")
        if not allowed_origin(origin, self.headers.get("Host", "")):
            return self.send_bytes(403, b"{}")
        self.send_response(204)
        self.send_cors_headers(origin)
        self.send_header("Cache-Control", "no-store")
        self.end_headers()

    def do_GET(self):
        if self.path != "/auth/local-codex/bridge":
            return self.send_bytes(404, b"{}")
        origin = self.headers.get("Origin", "")
        if not allowed_origin(origin, self.headers.get("Host", "")):
            return self.send_bytes(403, b"{}")
        body = bridge_html().encode()
        self.send_response(200)
        self.send_cors_headers(origin)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        frame_ancestors = PUBLIC_ORIGIN or "'none'"
        self.send_header(
            "Content-Security-Policy",
            f"default-src 'none'; script-src 'unsafe-inline'; connect-src 'self'; frame-ancestors {frame_ancestors}; base-uri 'none'; form-action 'none'",
        )
        self.send_header("Cross-Origin-Opener-Policy", "unsafe-none")
        self.end_headers()
        try:
            self.wfile.write(body)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def do_POST(self):
        prefix = "/auth/local-codex/"
        route = self.path[len(prefix):] if self.path.startswith(prefix) else ""
        if route not in {"index", "search", "thread", "changes"}:
            return self.send_bytes(404, b"{}")
        origin = self.headers.get("Origin", "")
        if not allowed_origin(origin, self.headers.get("Host", "")) or self.headers.get("X-Multica-Local") != "1":
            return self.send_bytes(403, b"{}")
        authorization = self.headers.get("Authorization", "")
        if not backend_authenticated(authorization):
            return self.send_bytes(401, b"{}")
        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            length = 0
        if length <= 0 or length > 4096 or self.headers.get("Content-Type", "").split(";", 1)[0] != "application/json":
            return self.send_bytes(400, b"{}")
        try:
            body = json.loads(self.rfile.read(length))
        except (ValueError, UnicodeDecodeError):
            return self.send_bytes(400, b"{}")
        if not isinstance(body, dict):
            return self.send_bytes(400, b"{}")
        try:
            reader = Reader(READER_DIRECTORY)
            if route == "index":
                data = reader.index()
            elif route == "thread" and isinstance(body.get("id"), str):
                data = reader.thread(body["id"])
            elif route == "changes" and isinstance(body.get("id"), str):
                data = reader.changes(body["id"])
            elif route == "search" and isinstance(body.get("query"), str) and 0 < len(body["query"].strip()) <= 160:
                data = reader.search(body["query"].strip(), body.get("progress") is True)
            else:
                return self.send_bytes(400, b"{}")
        except KeyError:
            return self.send_bytes(404, b"{}")
        except Exception as exc:
            print("Local Codex unavailable:", type(exc).__name__, flush=True)
            return self.send_bytes(503, b"{}")
        return self.send_bytes(200, json.dumps(data, ensure_ascii=False).encode())


def main():
    if not BACKEND_URL or not PUBLIC_ORIGIN:
        raise SystemExit("LOCAL_CODEX_BACKEND_URL and LOCAL_CODEX_PUBLIC_ORIGIN are required")
    host, port = GATEWAY_ADDR.rsplit(":", 1)
    server = ThreadingHTTPServer((host, int(port)), AgentHandler)
    print(f"Stellarsue local Codex agent listening on http://{GATEWAY_ADDR}", flush=True)
    server.serve_forever()


if __name__ == "__main__":
    main()
