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
# The bundle (dist/) holds every dependency but the encrypted-SQLite module, compiled C loaded at
# run time. It ships its C sources and a binary for every platform: keep only this platform's
# (Alpine: musl) and its JavaScript.
RUN mkdir -p /out/node_modules \
 && cd node_modules/better-sqlite3-multiple-ciphers \
 && keep="linuxmusl-$(node -p process.arch).node" \
 && test -f "prebuilds/$keep" \
 && find prebuilds -type f ! -name "$keep" -delete \
 && rm -rf deps src build binding.gyp \
 && cp -r . /out/node_modules/better-sqlite3-multiple-ciphers

# Node itself, without its debug symbols (about 20 MB less).
FROM node:26-alpine AS node
RUN apk add --no-cache binutils && strip /usr/local/bin/node

# Plain Alpine and the node binary: no npm, npx, corepack or yarn (about 18 MB), which deleting
# from the node image wouldn't remove (they'd stay in its layer). Same Alpine as node:26-alpine.
FROM alpine:3.25
# What the node binary links against: libstdc++, libgcc and libatomic (Intel and ARM alike).
RUN apk add --no-cache libstdc++ libgcc libatomic \
 && addgroup -g 1000 node && adduser -u 1000 -G node -s /bin/sh -D node
COPY --from=node /usr/local/bin/node /usr/local/bin/node
ENV NODE_ENV=production \
    PORT=8787 \
    DATA_DIR=/data
WORKDIR /app
COPY --from=deps /out/node_modules node_modules
COPY --from=build /app/server/dist server/dist
# static/ from the build stage: it includes the note editor bundle (editor.js, editor.css) and htmx.
COPY --from=build /app/server/static server/static
COPY server/package.json server/
# Fails the build (each platform; ARM under emulation) if node or the SQLite module can't load
# here, e.g. a missing system library, rather than shipping an image that can't start.
RUN node -e "const D = require('/app/node_modules/better-sqlite3-multiple-ciphers'); new D(':memory:').prepare('select 1').get()"
RUN mkdir -p /data && chown node:node /data
# Starts as root only to make the data folder usable (a NAS share, a volume created as root),
# then runs as the folder's owner: see server/src/privileges.ts. Never runs as root.
VOLUME /data
EXPOSE 8787
HEALTHCHECK --interval=60s --timeout=5s CMD wget -qO- http://127.0.0.1:8787/healthz || exit 1
WORKDIR /app/server
CMD ["node", "dist/index.js"]
