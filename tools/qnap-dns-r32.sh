#!/bin/sh
# Local-only helper. Never pushes, changes DNS config, invents a compose file, or resets /data.
set -eu
umask 077
R32_ROOT=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
R32_CONTAINER=${R32_CONTAINER:-dns-query-ui}
R32_SERVICE=${R32_SERVICE:-dns-query-ui}
R32_IMAGE=${R32_IMAGE:-dns-query-ui:4.11.31-candidate-local}
case "$R32_CONTAINER:$R32_SERVICE:$R32_IMAGE" in *[!A-Za-z0-9_.:/-]*) echo '名称或镜像标签含不支持字符' >&2; exit 1;; esac
case "${1:-help}" in
 help)
  echo '用法：sh tools/qnap-dns-r32.sh status | build | backup | upgrade | rollback'
  echo '默认只显示帮助。backup 要求容器已停止、R32_BACKUP_DIR 为新私有目录。'
  echo 'upgrade/rollback 只允许复用 R32_COMPOSE_FILE 指向的已有编排，且必须先 backup；无已有 Compose 时使用 Container Station 原配置只换镜像。'
  echo '完整步骤见 docs/dqi-r32/QNAP-UPGRADE.zh-CN.md；本脚本实机验收 NOT TESTED。'
  exit 0;;
 status)
  docker inspect -f 'image={{.Config.Image}} id={{.Image}} status={{.State.Status}} restart={{.RestartCount}}' "$R32_CONTAINER"
  exit 0;;
 build)
  # Always fingerprint src/ and static/ in a disposable Node 24 container.
  # The source archive may carry older prebuilt public/; the Docker build recreates it.
  R32_META=$(docker run --rm --network none \
    --mount "type=bind,src=$R32_ROOT,dst=/work,readonly" -w /work \
    node:24-alpine node --input-type=module -e \
    'import {sourceFingerprint} from "./build-fingerprint.mjs";const v=sourceFingerprint(process.cwd());console.log(v.buildRevision+" "+v.uiRevision)')
  R32_REV=${R32_META%% *}
  R32_UI=${R32_META#* }
  [ "${#R32_UI}" = 12 ] && [ "$R32_REV" = "r41131-$R32_UI" ] || { echo '无法从实际源码计算构建指纹，拒绝构建' >&2;exit 1; }
  docker build --pull=false --build-arg "DQI_BUILD_REVISION=$R32_REV" --build-arg "DQI_UI_REVISION=$R32_UI" -t "$R32_IMAGE" -f "$R32_ROOT/Dockerfile" "$R32_ROOT"
  # A successful /healthz is not enough: fail if native DuckDB is missing.
  docker run --rm --network none --entrypoint node "$R32_IMAGE" \
    --input-type=module -e 'import { DuckDBInstance } from "@duckdb/node-api"; await DuckDBInstance.create(":memory:"); console.log("IMAGE_DUCKDB_NATIVE=PASS")'
  echo '仅构建本地镜像并校验原生 DuckDB；现有容器未修改。';exit 0;;
 backup)
  : "${R32_BACKUP_DIR:?请设置新建备份目录的绝对路径}"
  case "$R32_BACKUP_DIR" in /*) ;; *) echo '备份目录必须为绝对路径' >&2;exit 1;; esac
  R32_PARENT=$(CDPATH= cd -- "$(dirname -- "$R32_BACKUP_DIR")" && pwd -P)
  R32_BASE=$(basename -- "$R32_BACKUP_DIR")
  case "$R32_BASE" in .|..|'') echo '备份目录名称无效' >&2;exit 1;;esac
  R32_BACKUP_DIR="$R32_PARENT/$R32_BASE"
  if [ -e "$R32_BACKUP_DIR" ]; then echo '备份目录已存在，拒绝覆盖' >&2;exit 1;fi
  [ "$(docker inspect -f '{{.State.Running}}' "$R32_CONTAINER")" = false ] || { echo '请先按原方式停止 UI 容器，禁止热拷贝数据库' >&2;exit 1; }
  R32_DATA=$(docker inspect -f '{{range .Mounts}}{{if eq .Destination "/data"}}{{.Source}}{{end}}{{end}}' "$R32_CONTAINER")
  [ -n "$R32_DATA" ] && [ -d "$R32_DATA" ] || { echo '无法确定原 /data，拒绝备份/重建' >&2;exit 1; }
  R32_DATA=$(CDPATH= cd -- "$R32_DATA" && pwd -P)
  case "$R32_BACKUP_DIR/" in "$R32_DATA/"*) echo '备份不可位于原 /data 内' >&2;exit 1;;esac
  mkdir -m 700 "$R32_BACKUP_DIR"
  docker inspect "$R32_CONTAINER" > "$R32_BACKUP_DIR/container.private.json"
  docker inspect -f '{{.Image}}' "$R32_CONTAINER" > "$R32_BACKUP_DIR/r31-image-id"
  tar -cf "$R32_BACKUP_DIR/data.tar" -C "$R32_DATA" .
  [ "$(docker inspect -f '{{.State.Running}}' "$R32_CONTAINER")" = false ] || { echo '备份期间容器曾启动，备份不得用于回滚' >&2;exit 1; }
  (cd "$R32_BACKUP_DIR" && sha256sum data.tar container.private.json r31-image-id > SHA256SUMS)
  touch "$R32_BACKUP_DIR/COMPLETE"
  echo '完整备份已保存在本机私有目录；不要上传 container.private.json 或 data.tar。';exit 0;;
 upgrade|rollback) R32_ACTION=$1;;
 *) echo '未知操作' >&2;exit 1;;
esac
: "${R32_BACKUP_DIR:?请设置已完成备份的目录}"
: "${R32_COMPOSE_FILE:?没有已有 Compose 文件时，必须使用 Container Station 原配置换镜像}"
[ -f "$R32_COMPOSE_FILE" ] && [ -f "$R32_BACKUP_DIR/COMPLETE" ] || { echo '缺少原编排或完整备份，拒绝继续' >&2;exit 1; }
[ -f "$R32_BACKUP_DIR/r31-image-id" ] || exit 1
(cd "$R32_BACKUP_DIR" && sha256sum -c SHA256SUMS) >/dev/null
if [ "$R32_ACTION" = rollback ];then R32_TARGET=$(cat "$R32_BACKUP_DIR/r31-image-id");else R32_TARGET=$R32_IMAGE;fi
case "$R32_TARGET" in *[!A-Za-z0-9_.:/-]*|'') echo '目标镜像无效' >&2;exit 1;;esac
docker image inspect "$R32_TARGET" > /dev/null
R32_OVERRIDE="$R32_BACKUP_DIR/$R32_ACTION-image-only.yml"
printf "services:\n  '%s':\n    image: '%s'\n    pull_policy: never\n" "$R32_SERVICE" "$R32_TARGET" > "$R32_OVERRIDE"
# No env/network/mount/port override; the original compose remains authoritative.
docker compose -f "$R32_COMPOSE_FILE" -f "$R32_OVERRIDE" up -d --no-deps --no-build "$R32_SERVICE"
echo '已按原编排仅替换 UI 镜像。请在本机核对 healthz、构建指纹、采集和 Schema 4111。'
