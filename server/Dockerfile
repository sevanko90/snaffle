# Production image for the Snaffle server. Build from the repository root:
#   docker build -f server/Dockerfile -t snaffle .

FROM node:26-alpine AS build
# Toolchain in case the encrypted-SQLite native module has no prebuilt binary for this platform.
RUN apk add --no-cache python3 make g++
WORKDIR /app
COPY package.json package-lock.json ./
COPY server/package.json server/
COPY extension/package.json extension/
RUN npm ci -w server --include-workspace-root
COPY server server
RUN npm run build -w server

FROM node:26-alpine AS deps
RUN apk add --no-cache python3 make g++
WORKDIR /app
COPY package.json package-lock.json ./
COPY server/package.json server/
COPY extension/package.json extension/
RUN npm ci -w server --omit=dev
# The encrypted-SQLite module ships its C sources and a binary for every platform: keep only
# this platform's (Alpine: musl), about 30 MB less.
RUN cd node_modules/better-sqlite3-multiple-ciphers \
 && keep="linuxmusl-$(node -p process.arch).node" \
 && test -f "prebuilds/$keep" \
 && find prebuilds -type f ! -name "$keep" -delete \
 && rm -rf deps src build binding.gyp

FROM node:26-alpine
# npm, npx and corepack aren't used at run time (commands are "node dist/cli.js ..."): 18 MB.
RUN rm -rf /usr/local/lib/node_modules /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack /opt/yarn* /usr/local/bin/yarn /usr/local/bin/yarnpkg
ENV NODE_ENV=production \
    PORT=8787 \
    DATA_DIR=/data
WORKDIR /app
COPY --from=deps /app/node_modules node_modules
COPY --from=build /app/server/dist server/dist
# static/ from the build stage: it includes the note editor bundle (editor.js, editor.css).
COPY --from=build /app/server/static server/static
COPY server/package.json server/
RUN mkdir -p /data && chown node:node /data
# Starts as root only to make the data folder usable (a NAS share, a volume created as root),
# then runs as the folder's owner: see server/src/privileges.ts. Never runs as root.
VOLUME /data
EXPOSE 8787
HEALTHCHECK --interval=60s --timeout=5s CMD wget -qO- http://127.0.0.1:8787/healthz || exit 1
WORKDIR /app/server
CMD ["node", "dist/index.js"]
