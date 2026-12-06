#!/bin/sh
# Run on an AMD64 QNAP, using only the frozen artifact and private restore copies.
set -eu
umask 077
usage() {
  printf '%s\n' "Usage: sh $0 OCI_ARTIFACT.zip BACKUP_SHA256SUMS [BACKUP_ROOT] [WORK_PARENT]" >&2
  exit 2
}
if [ "${1:-}" = '--cleanup-dry-run' ]; then
  [ "$#" -eq 2 ] || usage
  kit=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd -P)
  exec python3 "$kit/em-qnap-cleanup.py" "$2"
fi
[ "$#" -ge 2 ] && [ "$#" -le 4 ] || usage
artifact=$1
checksums=$2
backup=${3:-/share/Container/docker/dns-backup-before-j2-20261205-000159}
parent=${4:-/share/Container/docker}
budget=${EM_QNAP_MAX_BYTES:-17179869184}
cpus=${EM_QNAP_CPUS:-2}
memory=${EM_QNAP_MEMORY:-4g}
python_image=${EM_QNAP_PYTHON_IMAGE:-}
kit=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd -P)
expected=sha256:6e9b4b2cb236a701124a17bf58d32e7f138ca8cfed4a5fc40b07eceea91acafa
old=sha256:fabe46f783ab8646212285abbb448f9c9b3439ddde6446cdfc9779747413c520
tag=dns-query-ui-em:closeout-47539103926
test "$(uname -m)" = x86_64
test "$(docker version --format '{{.Server.Os}}/{{.Server.Arch}}')" = linux/amd64
test -f "$artifact"
artifact=$(readlink -f -- "$artifact")
backup=$(CDPATH= cd -- "$backup" && pwd -P)
checksums=$(readlink -f -- "$checksums")
parent=$(CDPATH= cd -- "$parent" && pwd -P)
case "$parent/" in "$backup/"*) printf '%s\n' 'Work directory must be outside the backup' >&2; exit 1 ;; esac
case "$checksums" in "$backup/"*) ;; *) printf '%s\n' 'Checksum file must be inside the backup' >&2; exit 1 ;; esac
work=$(mktemp -d "$parent/em-2-closeout.XXXXXXXX")
work=$(CDPATH= cd -- "$work" && pwd -P)
printf 'Private evidence directory: %s\n' "$work"
stdlib='import argparse,gzip,hashlib,json,pathlib,secrets,shutil,sys,tarfile,tempfile,zipfile,zlib; assert sys.version_info >= (3,9); assert gzip.decompress(gzip.compress(b"qa")) == b"qa"; assert hashlib.sha256(b"qa").digest()'
python_backend=host
if ! python3 -c "$stdlib" >/dev/null 2>&1; then
  if ! printf '%s\n' "$python_image" | grep -Eq '(^sha256:[0-9a-f]{64}$|^[^[:space:]@]+@sha256:[0-9a-f]{64}$)'; then
    printf '%s\n' 'Incomplete host Python. Set EM_QNAP_PYTHON_IMAGE to a locally available immutable Python image.' >&2
    exit 1
  fi
  docker image inspect "$python_image" >/dev/null
  python_backend=container
fi
python_exec() {
  if [ "$python_backend" = host ]; then python3 "$@"; return; fi
  docker run --rm -i --pull=never --network none --cap-drop ALL --security-opt no-new-privileges \
    --cpus "$cpus" --memory "$memory" --user "$(id -u):$(id -g)" \
    --mount "type=bind,src=$kit,dst=$kit,readonly" \
    --mount "type=bind,src=$artifact,dst=$artifact,readonly" \
    --mount "type=bind,src=$backup,dst=$backup,readonly" \
    --mount "type=bind,src=$work,dst=$work" \
    --entrypoint python3 "$python_image" "$@"
}
python_exec -c "$stdlib"
printf '%s\n' "$python_backend" > "$work/python-backend.txt"
python_exec - "$backup" "$work" <<'PY'
import pathlib, re, sys
backup, parent = (pathlib.Path(value).resolve(strict=True) for value in sys.argv[1:])
if backup == parent or backup in parent.parents:
    raise SystemExit("Work directory must be outside the backup")
mounts = []
for line in pathlib.Path("/proc/self/mountinfo").read_text().splitlines():
    left, right = line.split(" - ", 1)
    mount = pathlib.Path(re.sub(r"\\([0-7]{3})",lambda m:chr(int(m[1],8)),left.split()[4]))
    if mount == parent or mount in parent.parents:
        mounts.append((len(mount.parts),right.split()[0]))
if not mounts or max(mounts)[1] in {"tmpfs","ramfs","devtmpfs","rootfs"}:
    raise SystemExit("Use a persistent volume for work")
PY
cid=
cleanup() {
  status=$?
  if [ "$status" -ne 0 ] && [ "$status" -ne 3 ]; then
    printf "%s\n" "QNAP_CLOSEOUT_FAILED" > "$work/status.txt"
  fi
  if [ -n "$cid" ]; then
    docker stop -t 30 "$cid" >/dev/null 2>&1 || :
    docker inspect --format 'exit={{.State.ExitCode}} oom={{.State.OOMKilled}} image={{.Image}}' "$cid" > "$work/failed-container.txt" 2>/dev/null || :
    docker rm -fv "$cid" >/dev/null 2>&1 || :
  fi
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
printf '%s\n' 'QNAP_RUN_STARTED' > "$work/status.txt"
python_exec "$kit/em-qnap-backup.py" "$backup" "$checksums" "$work/staged" "$budget" > "$work/backup-receipt.json"
# Verify the immutable OCI bytes before importing into the display-only experiment tag.
python_exec "$kit/em-closeout-oci.py" "$artifact" --docker-archive "$work/amd64-load.tar" > "$work/image-receipt.json"
if existing=$(docker image inspect "$tag" --format '{{.Id}}' 2>/dev/null); then
  test "$existing" = "$expected" || { printf 'Tag collision: %s\n' "$tag" >&2; exit 1; }
fi
docker load -i "$work/amd64-load.tar"
test "$(docker image inspect "$tag" --format '{{.Id}}')" = "$expected"
test "$(docker image inspect "$expected" --format '{{.Os}}/{{.Architecture}}')" = linux/amd64
printf '%s\n' "$expected" > "$work/docker-config-id.txt"

validate_copy() {
  docker run --rm --pull=never --network none --cpus "$cpus" --memory "$memory" \
    --mount "type=bind,src=$work/staged,dst=/input,readonly" \
    --mount "type=bind,src=$work,dst=/trial" \
    --entrypoint node "$expected" tools/cold-data.mjs "$@" "$budget" --stopped
}
validate_copy backup /input /trial/verified > "$work/cold-backup-check.json"
validate_copy restore /trial/verified /trial/em-data > "$work/cold-restore-check.json"

synthetic=$(python_exec -c 'import secrets; print("em-closeout-"+secrets.token_hex(8)+".invalid")')
run_image() {
  cid=$(docker run -d --pull=never --network none --cpus "$cpus" --memory "$memory" \
    --mount "type=bind,src=$work/em-data,dst=/data" \
    --mount "type=bind,src=$kit/em-qnap-probe.mjs,dst=/em-check.mjs,readonly" "$1")
  test "$(docker inspect "$cid" --format '{{.Image}}')" = "$1"
  tries=0
  while [ "$tries" -lt 60 ]; do
    if docker exec "$cid" node -e "fetch('http://127.0.0.1/healthz',{signal:AbortSignal.timeout(1500)}).then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"; then return; fi
    tries=$((tries + 1))
    sleep 1
  done
  return 1
}
stop_image() {
  docker stop -t 30 "$cid" >/dev/null
  test "$(docker inspect "$cid" --format '{{.State.ExitCode}}')" = 0
  docker logs "$cid" 2>&1 | grep -q '已安全停止'
  docker rm -v "$cid" >/dev/null
  cid=
}
probe() {
  docker exec "$cid" node /em-check.mjs "$1" "$synthetic" > "$work/$1.json"
}
run_image "$expected"
probe initial
probe em-write
stop_image
run_image "$expected"
probe em-restart
stop_image
if ! docker image inspect "$old" >/dev/null 2>&1; then
  printf '%s\n' 'EM_PASS J2_ROLLBACK_PENDING_EXACT_IMAGE_ABSENT' > "$work/status.txt"
  cat "$work/status.txt"
  exit 3
fi
test "$(docker image inspect "$old" --format '{{.Id}}')" = "$old"
run_image "$old"
probe j2-rollback
stop_image
printf '%s\n' 'EM_PASS J2_ROLLBACK_PASS' > "$work/status.txt"
cat "$work/status.txt"
