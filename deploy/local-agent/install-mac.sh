#!/bin/sh
set -eu

# Install a downloaded Local Codex Agent as a per-user macOS LaunchAgent.
# This script uses only macOS built-ins and does not require Python or Go.

BACKEND_URL=${1:-${LOCAL_CODEX_BACKEND_URL:-}}
PUBLIC_ORIGIN=${2:-${LOCAL_CODEX_PUBLIC_ORIGIN:-$BACKEND_URL}}
BINARY_SOURCE=${3:-${MULTICA_LOCAL_CODEX_AGENT_BIN:-}}
INSTALL_DIR=${MULTICA_LOCAL_CODEX_AGENT_DIR:-"$HOME/Library/Application Support/Multica/LocalCodex"}
LABEL=local.multica.codex-agent
PLIST_DIR="$HOME/Library/LaunchAgents"
PLIST="$PLIST_DIR/$LABEL.plist"
TARGET="$INSTALL_DIR/multica-local-codex-agent"

if [ -z "$BACKEND_URL" ] || [ -z "$PUBLIC_ORIGIN" ] || [ -z "$BINARY_SOURCE" ]; then
  echo "Usage: $0 <backend-url> [public-origin] <agent-binary>" >&2
  echo "The binary can also be passed through MULTICA_LOCAL_CODEX_AGENT_BIN." >&2
  exit 2
fi
if [ "$(uname -s)" != "Darwin" ]; then
  echo "This installer must run on macOS." >&2
  exit 1
fi
if [ ! -f "$BINARY_SOURCE" ]; then
  echo "Local Codex Agent binary not found: $BINARY_SOURCE" >&2
  exit 1
fi

xml_escape() {
  printf '%s' "$1" | sed \
    -e 's/&/\\&amp;/g' \
    -e 's/</\\&lt;/g' \
    -e 's/>/\\&gt;/g' \
    -e 's/"/\\&quot;/g' \
    -e "s/'/\\&apos;/g"
}

mkdir -p "$INSTALL_DIR" "$PLIST_DIR"
install -m 700 "$BINARY_SOURCE" "$TARGET"

backend_xml=$(xml_escape "$BACKEND_URL")
origin_xml=$(xml_escape "$PUBLIC_ORIGIN")
directory_xml=$(xml_escape "${LOCAL_CODEX_DIRECTORY:-$HOME/.codex}")
target_xml=$(xml_escape "$TARGET")
install_dir_xml=$(xml_escape "$INSTALL_DIR")

cat > "$PLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$LABEL</string>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ProgramArguments</key>
  <array><string>$target_xml</string></array>
  <key>WorkingDirectory</key><string>$install_dir_xml</string>
  <key>ProcessType</key><string>Background</string>
  <key>ThrottleInterval</key><integer>10</integer>
  <key>EnvironmentVariables</key>
  <dict>
    <key>LOCAL_CODEX_BACKEND_URL</key><string>$backend_xml</string>
    <key>LOCAL_CODEX_PUBLIC_ORIGIN</key><string>$origin_xml</string>
    <key>LOCAL_CODEX_GATEWAY_ADDR</key><string>127.0.0.1:47362</string>
    <key>LOCAL_CODEX_DIRECTORY</key><string>$directory_xml</string>
  </dict>
</dict>
</plist>
EOF
chmod 600 "$PLIST"

DOMAIN="gui/$(id -u)"
# Remove the two-service installation if this account used the legacy
# development scripts. Their launch agents would otherwise race for 47362.
launchctl bootout "$DOMAIN/local.multica.codex-gateway" >/dev/null 2>&1 || true
launchctl bootout "$DOMAIN/local.multica.codex-reader" >/dev/null 2>&1 || true
launchctl bootout "$DOMAIN/$LABEL" >/dev/null 2>&1 || true
launchctl bootstrap "$DOMAIN" "$PLIST"

echo "Stellarsue Local Codex Agent 已安装并启动。"
echo "Gateway: http://127.0.0.1:47362"
