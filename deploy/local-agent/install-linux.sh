#!/usr/bin/env bash
set -euo pipefail

# Install a downloaded Local Codex Agent as a user-level systemd service.
# The script intentionally never needs Go, Python, or root privileges.

BACKEND_URL="${1:-${LOCAL_CODEX_BACKEND_URL:-}}"
PUBLIC_ORIGIN="${2:-${LOCAL_CODEX_PUBLIC_ORIGIN:-$BACKEND_URL}}"
BINARY_SOURCE="${3:-${MULTICA_LOCAL_CODEX_AGENT_BIN:-}}"
INSTALL_DIR="${MULTICA_LOCAL_CODEX_AGENT_DIR:-$HOME/.local/lib/multica-local-codex}"
CONFIG_DIR="${XDG_CONFIG_HOME:-$HOME/.config}/multica"
UNIT_DIR="$CONFIG_DIR/systemd/user"
TARGET="$INSTALL_DIR/multica-local-codex-agent"
ENV_FILE="$INSTALL_DIR/agent.env"
UNIT_FILE="$UNIT_DIR/multica-local-codex-agent.service"

if [[ -z "$BACKEND_URL" || -z "$PUBLIC_ORIGIN" || -z "$BINARY_SOURCE" ]]; then
  echo "Usage: $0 <backend-url> [public-origin] <agent-binary>" >&2
  echo "The binary can also be passed through MULTICA_LOCAL_CODEX_AGENT_BIN." >&2
  exit 2
fi
if [[ ! -f "$BINARY_SOURCE" ]]; then
  echo "Local Codex Agent binary not found: $BINARY_SOURCE" >&2
  exit 1
fi
if ! command -v systemctl >/dev/null 2>&1; then
  echo "systemctl is required for the Linux user-level installation." >&2
  exit 1
fi

mkdir -p "$INSTALL_DIR" "$UNIT_DIR"
install -m 755 "$BINARY_SOURCE" "$TARGET"

cat > "$ENV_FILE" <<EOF
LOCAL_CODEX_BACKEND_URL=$BACKEND_URL
LOCAL_CODEX_PUBLIC_ORIGIN=$PUBLIC_ORIGIN
LOCAL_CODEX_GATEWAY_ADDR=127.0.0.1:47362
LOCAL_CODEX_DIRECTORY=${LOCAL_CODEX_DIRECTORY:-$HOME/.codex}
EOF
chmod 600 "$ENV_FILE"

# Stop the legacy pair if it was installed on this account. Both services
# otherwise compete with the single Agent for the same loopback port.
systemctl --user disable --now multica-local-codex-gateway.service multica-local-codex-reader.service >/dev/null 2>&1 || true

cat > "$UNIT_FILE" <<EOF
[Unit]
Description=Stellarsue local Codex Agent

[Service]
EnvironmentFile=$ENV_FILE
ExecStart=$TARGET
WorkingDirectory=$INSTALL_DIR
Restart=always
RestartSec=2

[Install]
WantedBy=default.target
EOF

systemctl --user daemon-reload
systemctl --user enable --now multica-local-codex-agent.service

echo "Stellarsue Local Codex Agent 已安装并启动。"
echo "Gateway: http://127.0.0.1:47362"
