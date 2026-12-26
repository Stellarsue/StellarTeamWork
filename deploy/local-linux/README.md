# Linux local Codex gateway

This directory provides the Linux equivalent of the macOS and Windows local Codex integration. It runs two loopback-only services on the computer that owns the Codex data:

- The reader listens on `127.0.0.1:47361` and reads `~/.codex` in read-only mode.
- The gateway listens on `127.0.0.1:47362` and forwards authenticated browser requests to the reader.

The browser can keep using a remote Multica web server. The gateway checks the short-lived token issued by that server before it forwards a request to the reader.

## Install

Run from the repository root on the Linux desktop that runs Codex:

```bash
deploy/local-linux/install.sh \
  http://43.143.209.246:6018 \
  http://43.143.209.246:6018
```

The script installs two user-level systemd services and enables them for the current desktop login. No listener is exposed beyond loopback.

## Check

```bash
systemctl --user status multica-local-codex-reader.service
systemctl --user status multica-local-codex-gateway.service
curl http://127.0.0.1:47362/auth/local-codex/bridge
```

After the gateway responds, refresh the Multica local Codex project scan in the browser.

## Logs and removal

```bash
journalctl --user -u multica-local-codex-reader.service -u multica-local-codex-gateway.service -f
systemctl --user disable --now multica-local-codex-gateway.service multica-local-codex-reader.service
```
