#!/usr/bin/env bash
set -euo pipefail
image=$1
arch=$2
ui_sha=$3
work=$(mktemp -d "$RUNNER_TEMP/em-smoke.XXXXXXXX")
container="em-$GITHUB_RUN_ID-$GITHUB_RUN_ATTEMPT-$arch"
volume="$container-initial"
id=$(docker image inspect "$image" --format '{{.Id}}')
case "$arch" in amd64) node_arch=x64 ;; arm64) node_arch=arm64 ;; *) exit 1 ;; esac
cleanup() {
  local status=$?
  if [[ $status -ne 0 ]]; then docker logs --tail 40 "$container" 2>&1 || true; fi
  docker rm -fv "$container" >/dev/null 2>&1 || true
  docker volume rm "$volume" >/dev/null 2>&1 || true
  exit "$status"
}
trap cleanup EXIT

docker volume create "$volume" >/dev/null
docker run --rm --pull=never --network none --env INGEST_TOKEN=em-synthetic-test-only \
  --mount "type=volume,source=$volume,target=/data" \
  --entrypoint node "$image" tools/em-native-probe.mjs prepare "$node_arch" "$ui_sha"

start() {
  docker run -d --pull=never --network none --name "$container" \
    --mount "$1" --env INGEST_TOKEN=em-synthetic-test-only --env ARCHIVE_AFTER_DAYS=365 "$image" >/dev/null
  [[ "$(docker inspect --format '{{.Image}}' "$container")" == "$id" ]]
  local attempt
  for attempt in $(seq 1 30); do
    if docker exec "$container" node -e "fetch('http://127.0.0.1/healthz',{signal:AbortSignal.timeout(1500)}).then(x=>process.exit(x.ok?0:1)).catch(()=>process.exit(1))"; then
      return
    fi
    sleep 1
  done
  return 1
}
stop() {
  docker stop --time 15 "$container" >/dev/null
  [[ "$(docker inspect --format '{{.State.ExitCode}}' "$container")" == 0 ]]
  docker logs "$container" 2>&1 | grep -F '已安全停止'
  docker rm -v "$container" >/dev/null
}
probe() {
  docker exec "$container" node tools/em-native-probe.mjs "$1" "$node_arch" "$ui_sha"
}
copy_data() {
  docker run --rm --pull=never --network none \
    --mount "type=volume,source=$volume,target=/input,readonly" \
    --mount "type=bind,source=$work,target=/exercise" \
    --entrypoint node "$image" tools/cold-data.mjs "$@" 134217728 --stopped
}

start "type=volume,source=$volume,target=/data"
probe initial
stop
copy_data backup /input /exercise/backup
copy_data restore /exercise/backup /exercise/restored
restored_mount="type=bind,source=$work/restored,target=/data"
start "$restored_mount"
probe restored
stop
start "$restored_mount"
probe restarted
stop
