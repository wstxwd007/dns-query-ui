#!/bin/sh
# Local Candidate operations only. Never stops/replaces the production container.
set -eu
umask 077
DQI_SOURCE_ROOT=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
DQI_IMAGE='dns-query-ui:4.11.26-dqi-probe-r1-candidate'
DQI_RUNNER='dqi-coverage-runner:0.3.3-r1'
DQI_CONTAINER='dns-query-ui-dqi-isolated'
DQI_ACTION=${1:-help}
case "$DQI_ACTION" in
  help)
    echo 'Actions: verify | build | start-synthetic | start-copy /tmp/dqi-consistent-copy-* | export | benchmark | compare CN_ROOT FULL_ROOT | stop'
    echo 'Only isolated local copies are permitted. No production upgrade, snapshot creation or live database copying.'
    exit 0 ;;
  verify)
    docker run --rm --network bridge --mount "type=bind,src=$DQI_SOURCE_ROOT,dst=/work" -w /work node:24-alpine \
      sh -ec 'npm ci && npm test && npm run build && npm run verify:release'
    docker run --rm --network none --read-only --mount "type=bind,src=$DQI_SOURCE_ROOT,dst=/work,readonly" -w /work \
      --tmpfs /tmp:rw,nosuid,nodev,size=128m python:3.12-slim python -B -m unittest discover -s tools/tests -v
    exit 0 ;;
  build)
    docker build --pull=false -t "$DQI_IMAGE" -f "$DQI_SOURCE_ROOT/Dockerfile" "$DQI_SOURCE_ROOT"
    docker build --pull=false -t "$DQI_RUNNER" -f "$DQI_SOURCE_ROOT/Dockerfile.coverage-runner" "$DQI_SOURCE_ROOT"
    exit 0 ;;
  start-synthetic|start-copy)
    if docker inspect "$DQI_CONTAINER" >/dev/null 2>&1; then echo 'Refusing to replace an existing isolated container.' >&2; exit 1; fi
    DQI_RUN_ROOT=$(mktemp -d /tmp/dqi-isolated-host-XXXXXX)
    mkdir "$DQI_RUN_ROOT/data"
    DQI_MODE=synthetic
    if [ "$DQI_ACTION" = start-copy ]; then
      DQI_COPY=${2:-}
      case "$DQI_COPY" in /tmp/dqi-consistent-copy-*) ;; *) echo 'An independently verified, quiesced consistent copy in /tmp is required.' >&2; exit 1 ;; esac
      [ -d "$DQI_COPY" ] && [ ! -L "$DQI_COPY" ] && [ -f "$DQI_COPY/CONSISTENT-COPY.json" ]
      [ "$(CDPATH= cd -- "$DQI_COPY" && pwd -P)" = "$DQI_COPY" ]
      [ -f "$DQI_COPY/settings.sqlite" ] && [ -f "$DQI_COPY/dns-hot.duckdb" ]
      docker run --rm --network none --read-only --cap-drop ALL --security-opt no-new-privileges \
        --mount "type=bind,src=$DQI_COPY,dst=/input,readonly" --entrypoint node "$DQI_IMAGE" tools/dqi-check-copy.mjs /input
      # Source is a pre-existing offline copy, never the live /data directory.
      # Work on another disposable copy; leave the declared backup untouched.
      cp -pR "$DQI_COPY/." "$DQI_RUN_ROOT/data/"
      docker run --rm --network none --read-only --cap-drop ALL --security-opt no-new-privileges \
        --mount "type=bind,src=$DQI_RUN_ROOT/data,dst=/input,readonly" --entrypoint node "$DQI_IMAGE" tools/dqi-check-copy.mjs /input
      DQI_MODE=consistent-copy
    fi
    DQI_SECRET=$(od -An -N32 -tx1 /dev/urandom | tr -d ' \n')
    DQI_PASSWORD=$(od -An -N24 -tx1 /dev/urandom | tr -d ' \n')
    cat > "$DQI_RUN_ROOT/probe.env" <<EOF
DQI_COVERAGE_PROBE=1
DQI_COVERAGE_CANDIDATE=isolated-v1
DQI_COVERAGE_TOKEN=$DQI_SECRET
DQI_DATASET_MODE=$DQI_MODE
APP_USER=dqi-probe
APP_PASSWORD=$DQI_PASSWORD
CONFIG_PATH=/tmp/dqi-isolated-run/settings.sqlite
LOG_DATABASE_PATH=/tmp/dqi-isolated-run/dns-hot.duckdb
ARCHIVE_DIRECTORY=/tmp/dqi-isolated-run/archive
IP2REGION_XDB_PATH=/tmp/dqi-isolated-run/geoip/ip2region_v4.xdb
DOMAIN_LEARNING_CACHE_PATH=/tmp/dqi-isolated-run/cache/domain-learning.json
DASHBOARD_SNAPSHOT_ENABLED=0
DASHBOARD_SNAPSHOT_BACKFILL=0
DQI_PROBE_OUT=/tmp/dqi-coverage-private-export
PORT=80
EOF
    docker run -d --name "$DQI_CONTAINER" --network none --read-only \
      --cap-drop ALL --security-opt no-new-privileges --pids-limit 128 --memory 768m --cpus 2 \
      --label dqi.coverage=isolated-v1 --label "dqi.run-root=$DQI_RUN_ROOT" \
      --tmpfs /tmp:rw,nosuid,nodev,size=256m \
      --mount "type=bind,src=$DQI_RUN_ROOT/data,dst=/tmp/dqi-isolated-run" \
      --env-file "$DQI_RUN_ROOT/probe.env" "$DQI_IMAGE" node tools/dqi-isolated-server.mjs >/dev/null
    echo 'Isolated Candidate started; production is unchanged. Wait for ready:true in its local logs.'
    exit 0 ;;
  stop)
    DQI_LABEL=$(docker inspect -f '{{index .Config.Labels "dqi.coverage"}}' "$DQI_CONTAINER")
    [ "$DQI_LABEL" = isolated-v1 ] || exit 1
    docker stop "$DQI_CONTAINER" >/dev/null
    echo 'Isolated container stopped. Private data is retained locally for review; no production changes.'
    exit 0 ;;
  export|benchmark|compare) ;;
  *) echo 'Unknown action.' >&2; exit 1 ;;
esac
DQI_LABEL=$(docker inspect -f '{{index .Config.Labels "dqi.coverage"}}' "$DQI_CONTAINER")
DQI_NETWORK=$(docker inspect -f '{{.HostConfig.NetworkMode}}' "$DQI_CONTAINER")
DQI_RUN_ROOT=$(docker inspect -f '{{index .Config.Labels "dqi.run-root"}}' "$DQI_CONTAINER")
[ "$DQI_LABEL" = isolated-v1 ] && [ "$DQI_NETWORK" = none ]
case "$DQI_RUN_ROOT" in /tmp/dqi-isolated-host-*) ;; *) exit 1 ;; esac
case "$DQI_ACTION" in
  export)
    docker exec "$DQI_CONTAINER" node tools/dqi-probe-client.mjs
    [ ! -e "$DQI_RUN_ROOT/private" ]
    docker cp "$DQI_CONTAINER:/tmp/dqi-coverage-private-export" "$DQI_RUN_ROOT/private"
    chmod 700 "$DQI_RUN_ROOT/private"
    chmod 400 "$DQI_RUN_ROOT/private/"*
    echo 'Complete private CSVs remain on this QNAP. Never upload private/ or CSV files.' ;;
  benchmark)
    docker exec "$DQI_CONTAINER" node tools/dqi-probe-benchmark.mjs > "$DQI_RUN_ROOT/benchmark.json"
    cat "$DQI_RUN_ROOT/benchmark.json"
    echo 'The probe consumes the five-minute rate budget.' >&2 ;;
  compare)
    DQI_CN=${2:-};DQI_FULL=${3:-}
    [ -d "$DQI_CN" ] && [ -d "$DQI_FULL" ] && [ -d "$DQI_RUN_ROOT/private" ]
    # Read-only local mounts; Python sees only aggregate inputs and two SQLite libraries.
    docker run --rm --network none --read-only --user "$(id -u):$(id -g)" --cap-drop ALL --security-opt no-new-privileges \
      --tmpfs /tmp:rw,nosuid,nodev,size=32m --memory 256m --cpus 1 \
      --mount "type=bind,src=$DQI_RUN_ROOT/private,dst=/private,readonly" \
      --mount "type=bind,src=$DQI_CN,dst=/cn,readonly" --mount "type=bind,src=$DQI_FULL,dst=/full,readonly" \
      "$DQI_RUNNER" --candidate /cn --candidate /full --input-dir /private > "$DQI_RUN_ROOT/coverage-report.json.tmp"
    mv "$DQI_RUN_ROOT/coverage-report.json.tmp" "$DQI_RUN_ROOT/coverage-report.json"
    cat "$DQI_RUN_ROOT/coverage-report.json" ;;
esac
