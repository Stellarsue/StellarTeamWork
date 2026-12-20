#!/bin/sh
set -e
cd "$(dirname "$0")/../../apps/web"
export NEXT_PUBLIC_LOCAL_CODEX=true NEXT_TELEMETRY_DISABLED=1 NODE_OPTIONS=--max-old-space-size=4800 STANDALONE=true RAYON_NUM_THREADS=3 NEXT_PUBLIC_APP_VERSION=local
node_modules/.bin/next build
