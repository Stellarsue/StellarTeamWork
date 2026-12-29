#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
DATA_DIR="${MULTICA_LOCAL_CODEX_DATA_DIR:-$HOME/.local/share/multica-local-codex}"
UNIT_DIR="$HOME/.config/systemd/user"
BACKEND_URL="${1:-${MULTICA_LOCAL_CODEX_BACKEND_URL:-}}"
PUBLIC_ORIGIN="${2:-${MULTICA_LOCAL_CODEX_PUBLIC_ORIGIN:-$BACKEND_URL}}"

if [[ -z "$BACKEND_URL" || -z "$PUBLIC_ORIGIN" ]]; then
  echo "Usage: $0 <backend-url> [public-origin]" >&2
  exit 2
fi

mkdir -p "$DATA_DIR" "$UNIT_DIR"
install -m 600 "$ROOT/deploy/local-codex/reader.py" "$DATA_DIR/reader.py"
install -m 600 "$ROOT/deploy/local-codex/server.py" "$DATA_DIR/server.py"
install -m 600 "$ROOT/deploy/local-codex/index.html" "$DATA_DIR/index.html"
install -m 600 "$ROOT/deploy/local-codex/app.js" "$DATA_DIR/app.js"
install -m 600 "$ROOT/deploy/local-codex/app.css" "$DATA_DIR/app.css"
install -m 700 "$ROOT/deploy/local-linux/gateway.py" "$DATA_DIR/gateway.py"

if [[ ! -f "$DATA_DIR/reader.key" ]]; then
  umask 077
  python3 -c 'import secrets; print(secrets.token_hex(32))' > "$DATA_DIR/reader.key"
fi
chmod 600 "$DATA_DIR/reader.key"
reader_key="$(tr -d '\n' < "$DATA_DIR/reader.key")"

cat > "$DATA_DIR/gateway.env" <<EOF
LOCAL_CODEX_READER_KEY=$reader_key
LOCAL_CODEX_READER_URL=http://127.0.0.1:47361
LOCAL_CODEX_BACKEND_URL=$BACKEND_URL
LOCAL_CODEX_PUBLIC_ORIGIN=$PUBLIC_ORIGIN
LOCAL_CODEX_GATEWAY_ADDR=127.0.0.1:47362
EOF
chmod 600 "$DATA_DIR/gateway.env"

cat > "$UNIT_DIR/multica-local-codex-reader.service" <<EOF
[Unit]
Description=Stellarsue local Codex reader

[Service]
ExecStart=/usr/bin/python3 -B $DATA_DIR/server.py
WorkingDirectory=$DATA_DIR
Restart=always
RestartSec=2

[Install]
WantedBy=default.target
EOF

cat > "$UNIT_DIR/multica-local-codex-gateway.service" <<EOF
[Unit]
Description=Stellarsue local Codex gateway
After=multica-local-codex-reader.service
Requires=multica-local-codex-reader.service

[Service]
EnvironmentFile=$DATA_DIR/gateway.env
ExecStart=/usr/bin/python3 -B $DATA_DIR/gateway.py
WorkingDirectory=$DATA_DIR
Restart=always
RestartSec=2

[Install]
WantedBy=default.target
EOF

systemctl --user daemon-reload
systemctl --user enable --now multica-local-codex-reader.service multica-local-codex-gateway.service

echo "Stellarsue Linux Codex reader and gateway are running."
echo "Reader:  http://127.0.0.1:47361"
echo "Gateway: http://127.0.0.1:47362"
