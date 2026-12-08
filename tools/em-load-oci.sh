#!/usr/bin/env bash
set -euo pipefail

layout=$1
image=$2
work=$(mktemp -d "$RUNNER_TEMP/em-registry.XXXXXXXX")
cat > "$work/config.yml" <<EOF
version: 0.1
storage:
  filesystem:
    rootdirectory: $work/storage
http:
  addr: 127.0.0.1:5491
EOF
sudo systemctl stop docker-registry.service
docker-registry serve "$work/config.yml" > "$work/registry.log" 2>&1 &
registry_pid=$!
cleanup() {
  local status=$?
  kill "$registry_pid" 2>/dev/null || true
  wait "$registry_pid" 2>/dev/null || true
  if [[ $status -ne 0 ]]; then tail -n 80 "$work/registry.log"; fi
  exit "$status"
}
trap cleanup EXIT
export NO_PROXY="127.0.0.1,localhost,${NO_PROXY:-}" no_proxy="127.0.0.1,localhost,${no_proxy:-}"
ready=false
for _ in $(seq 1 20); do
  kill -0 "$registry_pid" 2>/dev/null || break
  if status=$(curl --noproxy '*' -s --max-time 2 -D "$work/headers" -o /dev/null -w '%{http_code}' http://127.0.0.1:5491/v2/) &&
     [[ $status == 200 ]] && grep -qi '^Docker-Distribution-API-Version: registry/2\.0' "$work/headers"; then
    ready=true
    break
  fi
  sleep 1
done
[[ $ready == true ]]
skopeo copy --dest-tls-verify=false --preserve-digests "oci:$layout:verified" docker://127.0.0.1:5491/dns-em:verified
[[ "$(skopeo inspect --tls-verify=false --format '{{.Digest}}' docker://127.0.0.1:5491/dns-em:verified)" == "${image##*@}" ]]
docker pull "$image"
docker image inspect "$image" --format '{{json .RepoDigests}}' | jq -e --arg image "$image" 'index($image) != null'
