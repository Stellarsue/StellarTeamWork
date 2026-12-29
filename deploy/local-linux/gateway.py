#!/usr/bin/env python3
"""Loopback-only Linux gateway for the local Codex reader."""

from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from urllib.error import HTTPError, URLError
from urllib.request import Request, ProxyHandler, build_opener


READER_URL = os.environ.get("LOCAL_CODEX_READER_URL", "http://127.0.0.1:47361").rstrip("/")
READER_KEY = os.environ.get("LOCAL_CODEX_READER_KEY", "")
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
    return not origin or origin in {PUBLIC_ORIGIN, f"http://{host}", f"https://{host}"}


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


class GatewayHandler(BaseHTTPRequestHandler):
    def log_message(self, *_args):
        return

    def send_bytes(self, status, body, content_type="application/json"):
        self.send_response(status)
        self.send_header("Content-Type", content_type + "; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        try:
            self.wfile.write(body)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def do_GET(self):
        if self.path != "/auth/local-codex/bridge":
            return self.send_bytes(404, b"{}")
        body = bridge_html().encode()
        self.send_response(200)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        frame_ancestors = PUBLIC_ORIGIN or "'none'"
        self.send_header("Content-Security-Policy", f"default-src 'none'; script-src 'unsafe-inline'; connect-src 'self'; frame-ancestors {frame_ancestors}; base-uri 'none'; form-action 'none'")
        self.send_header("Cross-Origin-Opener-Policy", "unsafe-none")
        self.end_headers()
        self.wfile.write(body)

    def do_POST(self):
        prefix = "/auth/local-codex/"
        if not self.path.startswith(prefix) or self.path[len(prefix):] not in {"index", "search", "thread", "changes"}:
            return self.send_bytes(404, b"{}")
        if not allowed_origin(self.headers.get("Origin", ""), self.headers.get("Host", "")):
            return self.send_bytes(403, b"{}")
        if self.headers.get("X-Multica-Local") != "1":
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
        body = self.rfile.read(length)
        request = Request(
            f"{READER_URL}/{self.path[len(prefix):]}",
            data=body,
            headers={"Authorization": f"Bearer {READER_KEY}", "Content-Type": "application/json"},
            method="POST",
        )
        try:
            with opener().open(request, timeout=30) as response:
                return self.send_bytes(response.status, response.read(), response.headers.get_content_type())
        except HTTPError as error:
            return self.send_bytes(error.code, error.read())
        except (URLError, OSError):
            return self.send_bytes(503, b"{}")


def main():
    if len(READER_KEY) != 64 or not BACKEND_URL or not PUBLIC_ORIGIN:
        raise SystemExit("LOCAL_CODEX_READER_KEY, LOCAL_CODEX_BACKEND_URL and LOCAL_CODEX_PUBLIC_ORIGIN are required")
    host, port = GATEWAY_ADDR.rsplit(":", 1)
    server = ThreadingHTTPServer((host, int(port)), GatewayHandler)
    print(f"Stellarsue Linux Codex gateway listening on http://{GATEWAY_ADDR}", flush=True)
    server.serve_forever()


if __name__ == "__main__":
    main()
