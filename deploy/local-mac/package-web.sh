#!/bin/bash
# Reuse the installed Linux Next runtime of the same version. Replace only web output.
set -euo pipefail
cd "$(dirname "$0")/../.."
runtime=ghcr.io/multica-ai/multica-web:latest
version=$(node -p "require('./apps/web/node_modules/next/package.json').version")
test "$(docker run --pull=never --rm --network none "$runtime" node -p "require('./apps/web/node_modules/next/package.json').version")" = "$version"
build=apps/web/.next/standalone/apps/web
test -s "$build/.next/BUILD_ID"
test -s "$build/server.js"
cat > .multica/Dockerfile.core <<'DOCKER'
FROM ghcr.io/multica-ai/multica-web:latest
USER root
WORKDIR /app/apps/web
RUN find .next public -mindepth 1 -delete
COPY --chown=nextjs:nodejs apps/web/.next/standalone/apps/web/.next ./.next
COPY --chown=nextjs:nodejs apps/web/.next/standalone/apps/web/server.js ./server.js
COPY --chown=nextjs:nodejs apps/web/.next/static ./.next/static
COPY --chown=nextjs:nodejs apps/web/public ./public
WORKDIR /app
USER nextjs
CMD ["node", "apps/web/server.js"]
DOCKER
ctx=$(mktemp -d .multica/core-context.XXXXXX)
trap 'find "$ctx" -depth -delete' EXIT
COPYFILE_DISABLE=1 tar -cf - .multica/Dockerfile.core "$build/.next" "$build/server.js" apps/web/.next/static apps/web/public | tar -xf - -C "$ctx"
docker build --network=none -f "$ctx/.multica/Dockerfile.core" -t multica-web:core "$ctx"
