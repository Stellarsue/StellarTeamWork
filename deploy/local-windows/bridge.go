package main

import (
	"encoding/json"
	"strings"
)

// localCodexBridgeTemplate is loaded in a same-origin loopback window when a
// remote page is served over plain HTTP. Browsers reject a non-secure page's
// direct requests to the more-private loopback address. The window itself is a
// loopback origin, so its request to the Gateway is same-origin and can safely
// return the small JSON response through postMessage.
const localCodexBridgeTemplate = `<!doctype html>
<meta charset="utf-8">
<title>Stellarsue</title>
<style>html,body{width:1px;height:1px;margin:0;overflow:hidden;background:transparent}</style>
<script>
(() => {
  const expectedOrigin = __PUBLIC_ORIGIN__;
  const routes = new Set(["index", "search", "thread", "changes"]);
  const targetOrigin = expectedOrigin || "*";
  const owner = window.opener || window.parent;
  // Chromium may honor the popup request but ignore its initial 1x1/off-screen
  // features. A script-opened window is allowed to resize and move itself, so
  // make the bridge unobtrusive on browsers that initially show it normally.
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
</script>`

func localCodexBridgeHTML(publicOrigin string) string {
	origin, _ := json.Marshal(strings.TrimRight(strings.TrimSpace(publicOrigin), "/"))
	return strings.Replace(localCodexBridgeTemplate, "__PUBLIC_ORIGIN__", string(origin), 1)
}

func localCodexBridgeCSP(publicOrigin string) string {
	origin := strings.TrimRight(strings.TrimSpace(publicOrigin), "/")
	if origin == "" || strings.ContainsAny(origin, " \t\r\n;'") {
		origin = "'none'"
	}
	return "default-src 'none'; script-src 'unsafe-inline'; connect-src 'self'; frame-ancestors " + origin + "; base-uri 'none'; form-action 'none'"
}
