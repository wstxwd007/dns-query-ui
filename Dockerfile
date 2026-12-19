# Build UI at image creation time. Never ship stale source-package public assets.
FROM node:24-alpine AS ui-build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY index.html vite.config.ts svelte.config.js tsconfig.json Dockerfile ./
COPY *.mjs ./
COPY src ./src
COPY static ./static
COPY domain-intelligence ./domain-intelligence
COPY vendor ./vendor
ARG DQI_BUILD_REVISION
ARG DQI_UI_REVISION
RUN npm run build && npm run verify:release && node -e "const b=require('./public/build.json'); if(b.buildRevision!==process.env.DQI_BUILD_REVISION||b.uiRevision!==process.env.DQI_UI_REVISION)process.exit(1)"

FROM node:24-alpine

WORKDIR /app
ARG DQI_BUILD_REVISION
ARG DQI_UI_REVISION
LABEL org.opencontainers.image.version="4.11.30" \
    org.opencontainers.image.source="https://github.com/wstxwd007/dns-query-ui" \
    org.opencontainers.image.revision=$DQI_BUILD_REVISION \
    io.dns-query-ui.ui-revision=$DQI_UI_REVISION \
    io.dns-query-ui.candidate="v4.11.30-candidate"

ENV NODE_ENV=production \
    IP2REGION_XDB_PATH=/data/geoip/ip2region_v4.xdb \
    NPM_CONFIG_FUND=false \
    NPM_CONFIG_UPDATE_NOTIFIER=false \
    PORT=80 \
    CONFIG_PATH=/data/settings.sqlite \
    LOG_DATABASE_PATH=/data/dns-hot.duckdb \
    ARCHIVE_DIRECTORY=/data/archive \
    RETENTION_DAYS=365 \
    ARCHIVE_AFTER_DAYS=14 \
    MIN_ARCHIVE_FREE_BYTES=536870912 \
    TZ=Asia/Shanghai

COPY package.json package-lock.json ./
# DuckDB's platform bindings are transitive optional dependencies. npm can
# successfully finish while omitting a failed optional native download.
# Explicitly install the *same locked version* for Alpine's musl runtime and
# fail the IMAGE BUILD if the actual native driver cannot load. No /data access.
RUN set -eu; \
    npm ci --omit=dev --include=optional; \
    case "$(node -p 'process.platform + "-" + process.arch')" in \
      linux-x64) NATIVE='@duckdb/node-bindings-linux-x64-musl@1.5.5-r.1' ;; \
      linux-arm64) NATIVE='@duckdb/node-bindings-linux-arm64-musl@1.5.5-r.1' ;; \
      *) echo 'Unsupported Alpine architecture for DuckDB' >&2; exit 1 ;; \
    esac; \
    npm install --no-save --package-lock=false --ignore-scripts --omit=dev --include=optional "$NATIVE"; \
    node --input-type=module -e 'import { DuckDBInstance } from "@duckdb/node-api"; await DuckDBInstance.create(":memory:"); console.log("DuckDB native binding ready")'

# Keep the runtime module set aligned with the source tree. A fixed list missed
# client-note-types.mjs in R8-R4 and allowed a build that crashed at startup.
COPY *.mjs ./
COPY tools/dqi-github-diagnose.mjs tools/dqi-local-api-benchmark.mjs tools/dqi-local-export.mjs tools/dqi-local-compare.mjs tools/dqi-check-copy.mjs tools/dqi-probe-client.mjs tools/dqi-isolated-server.mjs tools/dqi-synthetic-fixture.mjs tools/dqi-probe-benchmark.mjs tools/dqi-control.mjs tools/dqi-integration-server.mjs tools/dqi-integration-benchmark.mjs ./tools/
COPY tools/cold-data.mjs ./tools/
COPY domain-intelligence ./domain-intelligence
COPY vendor ./vendor
COPY --from=ui-build /app/public ./public

# Fail the image build if server.mjs imports a missing runtime module.
# Importing it here is safe: only direct execution starts the HTTP server.
RUN node --input-type=module -e 'await import("./dqi-full-release-source.mjs"); await import("./dqi-publisher-release-source.mjs"); await import("./dqi-publisher-channel.mjs"); await import("./server.mjs"); console.log("IMAGE_RUNTIME_IMPORTS=PASS"); console.log("IMAGE_DQI_RELEASE_SOURCE=PASS"); console.log("IMAGE_DQI_PUBLISHER_CHANNEL=PASS")'

RUN node release-assets.mjs && mkdir -p /data/archive /data/tmp /data/cache /data/geoip /data/backups

EXPOSE 80
VOLUME ["/data"]

STOPSIGNAL SIGTERM

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:80/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "server.mjs"]
