#!/bin/sh
# v4.11.27 isolated integration only; no production container or /data mount.
set -eu
umask 077
DQI_SOURCE_ROOT=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
DQI_IMAGE='wstxwd007/dns-query-ui:4.11.27-dqi-integration-r1-candidate'
DQI_CONTAINER='dns-query-ui-dqi-integration-isolated'
DQI_ACTION=${1:-help}
case "$DQI_ACTION" in
  help)
    echo 'verify | build | start-synthetic CN_ROOT FULL_ROOT | start-preview CN_ROOT FULL_ROOT | start-copy CN_ROOT FULL_ROOT /tmp/dqi-consistent-copy-*'
    echo 'status | enable cn-priority|full | disable | rollback | benchmark | stop | resume'
    echo 'Default network=none. Preview publishes only QNAP loopback 127.0.0.1:18027; use SSH forwarding.'
    echo 'No production changes, no push, no delete. Candidate activation is never production approval.'
    exit 0 ;;
  verify)
    docker run --rm --network bridge --mount "type=bind,src=$DQI_SOURCE_ROOT,dst=/work" -w /work node:24-alpine \
      sh -ec 'npm ci && npm test && npm run build && npm run verify:release'
    docker run --rm --network none --read-only --mount "type=bind,src=$DQI_SOURCE_ROOT,dst=/work,readonly" -w /work \
      --tmpfs /tmp:rw,nosuid,nodev,size=128m python:3.12-slim \
      sh -ec 'python -B -m unittest discover -s tools/tests -v && python -B tools/dqi-create-oracle.py'
    exit 0 ;;
  build)
    docker build --pull=false -t "$DQI_IMAGE" -f "$DQI_SOURCE_ROOT/Dockerfile" "$DQI_SOURCE_ROOT"
    exit 0 ;;
  start-synthetic|start-preview|start-copy)
    if docker inspect "$DQI_CONTAINER" >/dev/null 2>&1; then echo 'Refusing to replace an existing isolated container.' >&2; exit 1; fi
    DQI_CN=${2:-}; DQI_FULL=${3:-}
    for DQI_BUNDLE in "$DQI_CN" "$DQI_FULL"; do
      [ -d "$DQI_BUNDLE" ] && [ ! -L "$DQI_BUNDLE" ] && [ -f "$DQI_BUNDLE/candidate-bundle.json" ]
      [ "$(CDPATH= cd -- "$DQI_BUNDLE" && pwd -P)" = "$DQI_BUNDLE" ]
    done
    DQI_RUN_ROOT=$(mktemp -d /tmp/dqi-isolated-host-integration-XXXXXX)
    mkdir "$DQI_RUN_ROOT/data"
    DQI_MODE=synthetic
    if [ "$DQI_ACTION" = start-copy ]; then
      DQI_COPY=${4:-}
      case "$DQI_COPY" in /tmp/dqi-consistent-copy-*) ;; *) echo 'Requires a pre-existing independently verified clean shutdown copy.' >&2; exit 1 ;; esac
      [ -d "$DQI_COPY" ] && [ ! -L "$DQI_COPY" ] && [ -f "$DQI_COPY/CONSISTENT-COPY.json" ]
      [ "$(CDPATH= cd -- "$DQI_COPY" && pwd -P)" = "$DQI_COPY" ]
      docker run --rm --network none --read-only --cap-drop ALL --security-opt no-new-privileges \
        --mount "type=bind,src=$DQI_COPY,dst=/input,readonly" --entrypoint node "$DQI_IMAGE" tools/dqi-check-copy.mjs /input
      cp -pR "$DQI_COPY/." "$DQI_RUN_ROOT/data/"
      docker run --rm --network none --read-only --cap-drop ALL --security-opt no-new-privileges \
        --mount "type=bind,src=$DQI_RUN_ROOT/data,dst=/input,readonly" --entrypoint node "$DQI_IMAGE" tools/dqi-check-copy.mjs /input
      DQI_MODE=consistent-copy
    fi
    DQI_SECRET=$(od -An -N32 -tx1 /dev/urandom | tr -d ' \n')
    DQI_PASSWORD=$(od -An -N24 -tx1 /dev/urandom | tr -d ' \n')
    DQI_PREVIEW=0
    [ "$DQI_ACTION" != start-preview ] || DQI_PREVIEW=1
    cat > "$DQI_RUN_ROOT/isolated.env" <<ENV
DQI_COVERAGE_PROBE=1
DQI_COVERAGE_CANDIDATE=isolated-v1
DQI_COVERAGE_TOKEN=$DQI_SECRET
DQI_ISOLATED_TEST=1
DQI_DATASET_MODE=$DQI_MODE
DQI_UI_PREVIEW=$DQI_PREVIEW
APP_USER=dqi-preview
APP_PASSWORD=$DQI_PASSWORD
CONFIG_PATH=/tmp/dqi-isolated-run/settings.sqlite
LOG_DATABASE_PATH=/tmp/dqi-isolated-run/dns-hot.duckdb
ARCHIVE_DIRECTORY=/tmp/dqi-isolated-run/archive
IP2REGION_XDB_PATH=/tmp/dqi-isolated-run/geoip/ip2region_v4.xdb
DOMAIN_LEARNING_CACHE_PATH=/tmp/dqi-isolated-run/cache/domain-learning.json
DQI_STORAGE_ROOT=/tmp/dqi-isolated-run/intelligence
DQI_CANDIDATE_CN_ROOT=/opt/dqi-cn
DQI_CANDIDATE_FULL_ROOT=/opt/dqi-full
DASHBOARD_SNAPSHOT_ENABLED=0
DASHBOARD_SNAPSHOT_BACKFILL=0
PORT=80
ENV
    if [ "$DQI_PREVIEW" = 1 ]; then
      set -- --network bridge -p 127.0.0.1:18027:80
    else
      set -- --network none
    fi
    docker run -d --name "$DQI_CONTAINER" "$@" --read-only --cap-drop ALL \
      --security-opt no-new-privileges --pids-limit 128 --memory 768m --cpus 2 \
      --label dqi.integration=isolated-v1 --label "dqi.run-root=$DQI_RUN_ROOT" \
      --tmpfs /tmp:rw,nosuid,nodev,size=256m \
      --mount "type=bind,src=$DQI_RUN_ROOT/data,dst=/tmp/dqi-isolated-run" \
      --mount "type=bind,src=$DQI_CN,dst=/opt/dqi-cn,readonly" \
      --mount "type=bind,src=$DQI_FULL,dst=/opt/dqi-full,readonly" \
      --env-file "$DQI_RUN_ROOT/isolated.env" "$DQI_IMAGE" node tools/dqi-integration-server.mjs >/dev/null
    echo "Isolated container started, DQI OFF. Private run directory: $DQI_RUN_ROOT"
    echo 'Credentials are in isolated.env; view locally only. Never upload env/data/CSV or private logs.'
    exit 0 ;;
  status|enable|disable|rollback|benchmark|stop|resume) ;;
  *) echo 'Unknown action.' >&2; exit 1 ;;
esac
DQI_LABEL=$(docker inspect -f '{{index .Config.Labels "dqi.integration"}}' "$DQI_CONTAINER")
[ "$DQI_LABEL" = isolated-v1 ]
DQI_RUN_ROOT=$(docker inspect -f '{{index .Config.Labels "dqi.run-root"}}' "$DQI_CONTAINER")
case "$DQI_RUN_ROOT" in /tmp/dqi-isolated-host-integration-*) ;; *) exit 1 ;; esac
case "$DQI_ACTION" in
  stop) docker stop "$DQI_CONTAINER" >/dev/null; echo 'Isolated container stopped; all data/releases retained.' ;;
  resume) docker start "$DQI_CONTAINER" >/dev/null; echo 'Isolated container resumed; DQI must be explicitly enabled again.' ;;
  benchmark)
    docker exec "$DQI_CONTAINER" node tools/dqi-integration-benchmark.mjs > "$DQI_RUN_ROOT/integration-benchmark.json.tmp"
    mv "$DQI_RUN_ROOT/integration-benchmark.json.tmp" "$DQI_RUN_ROOT/integration-benchmark.json"
    docker stats --no-stream --format '{{json .}}' "$DQI_CONTAINER" > "$DQI_RUN_ROOT/container-resources.json"
    cat "$DQI_RUN_ROOT/integration-benchmark.json"
    echo 'Benchmark ends with DQI disabled. This is not production performance acceptance.' >&2 ;;
  *) docker exec "$DQI_CONTAINER" node tools/dqi-control.mjs "$DQI_ACTION" "${2:-}" ;;
esac
