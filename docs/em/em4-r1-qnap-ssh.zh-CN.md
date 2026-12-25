# EM-4-R1 QNAP SSH 命令

**本轮 Gate A 阻断实机准入。** 以下命令已经按原包审计，留待资源控制边界复核通过后执行。本次交接没有在 NAS 执行任何命令。

## 准备输入

将以下四个原件复制到 NAS 上新建的私有输入目录。使用操作者已有的 SSH 账号和传输方式。

- EM-4-R1-QNAP-47629097661-J4-15964778082.zip
- EM-4-R1-QNAP-47629097661-J4-15964778082.zip.sha256
- 15978608716.zip
- 15964778082.zip

EM_R1_INPUT_DIR 指向该目录。EM_R1_WORK_PARENT 指向已确认的持久化私有卷目录，工作区将是生产及冷备目录之外的兄弟目录。BACKUP_SUMS 指向生成冷备时保存的原 SHA256 清单。原清单的实际文件名须在 NAS 上确认，现场只读核对即可。J4 QA 授权截止北京时间 2026-12-09 10:10:23。原包装器会在恢复前检查当前时间，使用 NAS 的真实时钟。

## 只读检查和原包调用

以下可保存为 NAS 上的临时 Shell 文件并由 sh 执行。EM_R1_GATE_A 只有在安全边界重新核对通过后才按现场放行记录设置为 PASS。此条件只表达执行前提，当前任务的结论仍为阻断。

```sh
set -eu
umask 077
: "${EM_R1_GATE_A:?Gate A 尚未通过，停止实机验收}"
[ "$EM_R1_GATE_A" = PASS ]
: "${EM_R1_INPUT_DIR:?指定已传输原件的绝对目录}"
: "${EM_R1_WORK_PARENT:?指定生产及冷备之外的私有持久化目录}"
: "${BACKUP_SUMS:?指定原冷备生成时保存的 SHA256 清单绝对路径}"

production=dns-query-ui
prod_data=$(CDPATH= cd -- /share/Container/docker/dns && pwd -P)
backup=$(CDPATH= cd -- /share/Container/docker/dns-backup-before-j2-20261205-000159 && pwd -P)
inputs=$(CDPATH= cd -- "$EM_R1_INPUT_DIR" && pwd -P)
parent=$(CDPATH= cd -- "$EM_R1_WORK_PARENT" && pwd -P)
sums=$(readlink -f -- "$BACKUP_SUMS")
j2=sha256:fabe46f783ab8646212285abbb448f9c9b3439ddde6446cdfc9779747413c520
kit_name=EM-4-R1-QNAP-47629097661-J4-15964778082.zip
for path in "$inputs" "$parent"; do
  case "$path/" in
    "$prod_data/"*|"$backup/"*) printf '%s\n' '需要生产和原冷备以外的路径' >&2; exit 1 ;;
  esac
done
test -f "$sums"
case "$sums" in "$backup/"*) ;; *) printf '%s\n' '原清单必须位于冷备根目录内' >&2; exit 1 ;; esac
test "$(docker image inspect --format '{{.Id}}' "$j2")" = "$j2"
test "$(docker inspect --type container --format '{{.Image}}' "$production")" = "$j2"
test "$(docker inspect --type container --format '{{.State.Running}}' "$production")" = true
actual_data=$(docker inspect --type container \
  --format '{{range .Mounts}}{{if and (eq .Destination "/data") (eq .Type "bind")}}{{.Source}}{{end}}{{end}}' \
  "$production")
test -n "$actual_data"
test "$(CDPATH= cd -- "$actual_data" && pwd -P)" = "$prod_data"

# 验证传输的三个原件后才解包，原始 ZIP 保留。
(
  cd -- "$inputs"
  sha256sum -c "$kit_name.sha256"
  printf '%s  %s\n' \
    'd9197d00da261b40f91e5a4176623cf9a03327a51370d56170c5f45b9b64d1b1' "$kit_name" \
    '3421e8a0aadd99bc4b4e46aefe302116a98749e29db39ca23d913eb298c4e12f' 15978608716.zip \
    'ab2c4c0eb49dbc3700dddac00c7ed2f190dc8ddf6cddedab931befd9bfa193a5' 15964778082.zip |
    sha256sum -c -
)
receipt=$(mktemp -d "$parent/em-r1-production-proof.XXXXXXXX")
kitdir="$receipt/kit"
mkdir "$kitdir"
unzip -q "$inputs/$kit_name" -d "$kitdir"
(cd -- "$kitdir" && sha256sum -c SHA256SUMS)

# Docker 输出可能包含实际挂载和网络值。在 NAS 内即时计算摘要。
snapshot() {
  output=$1
  : > "$output"
  docker inspect --type container --format \
    'container={{.Id}} image={{.Image}} started={{.State.StartedAt}} restartCount={{.RestartCount}} running={{.State.Running}} status={{.State.Status}}' \
    "$production" >> "$output"
  mounts=$(docker inspect --type container --format '{{json .Mounts}}' "$production")
  network=$(docker inspect --type container --format '{{.HostConfig.NetworkMode}} {{json .NetworkSettings.Networks}}' "$production")
  printf 'mounts ' >> "$output"
  printf '%s' "$mounts" | sha256sum >> "$output"
  printf 'network ' >> "$output"
  printf '%s' "$network" | sha256sum >> "$output"
  docker exec "$production" node -e 'const p=Number(process.env.PORT||80); if(!Number.isInteger(p)||p<1||p>65535)process.exit(1); fetch("http://127.0.0.1:"+p+"/healthz",{signal:AbortSignal.timeout(5000)}).then(async r=>{const j=await r.json(); if(!r.ok||j.status!=="ok"||j.schemaVersion!==4111)process.exit(1); console.log("health=ok schema=4111")}).catch(()=>process.exit(1))' >> "$output"
}
resources() {
  date -u '+utc=%Y-%m-%dT%H:%M:%SZ'
  df -Pk "$parent" | awk 'NR==2{print "availableKiB="$4}'
  awk '/^MemTotal:|^MemAvailable:/{print $1 $2 " KiB"}' /proc/meminfo
  awk '{print "loadavg="$1" "$2" "$3}' /proc/loadavg
}
snapshot "$receipt/production-before.txt"
resources > "$receipt/nas-before.txt"

# 宿主 Python 缺少标准库时，调用前按原包说明提供本机已有的
# EM_QNAP_PYTHON_IMAGE。CPU/内存预算使用原包的 EM_QNAP_CPUS 和 EM_QNAP_MEMORY。
code=0
EM_QNAP_PRODUCTION_CONTAINER="$production" EM_QNAP_J4_QA_ZIP="$inputs/15964778082.zip" \
  sh "$kitdir/em-qnap-closeout.sh" "$inputs/15978608716.zip" "$sums" "$backup" "$parent" \
  > "$receipt/kit-console.log" 2>&1 || code=$?
snapshot "$receipt/production-after.txt"
resources > "$receipt/nas-after.txt"
printf '%s\n' "$code" > "$receipt/kit-exit-code.txt"
if cmp -s "$receipt/production-before.txt" "$receipt/production-after.txt"; then
  printf '%s\n' 'PRODUCTION_SNAPSHOT_MATCH' > "$receipt/production-comparison.txt"
else
  printf '%s\n' 'PRODUCTION_SNAPSHOT_CHANGED' > "$receipt/production-comparison.txt"
  exit 1
fi
printf 'Local receipt: %s\n' "$receipt"
exit "$code"
```

原包控制台给出其创建的 em-4-r1-closeout.* 私有路径。需要预览中间副本时，从该控制台确认实际路径，通过已验过的同一脚本执行下面命令。不要上传目录、日志、Docker inspect 原文或原始查询行。

```sh
: "${R1_TRIAL_DIR:?指定控制台报告的实际演练目录}"
: "${R1_KIT_DIR:?指定 Local receipt 所示目录下的 kit 子目录}"
sh "$R1_KIT_DIR/em-qnap-closeout.sh" --cleanup-dry-run "$R1_TRIAL_DIR"
```

## 原包覆盖与需补证项目

- 原包会从固定 SHA256 的 OCI 导入 AMD64，使用独立可写副本和 network none。状态、试验环境的原始回执、快照及采样均留在 NAS。生产快照比较涵盖 Container ID、Image ID、启动时间、RestartCount、挂载与网络摘要及 HTTP 健康。实际挂载路径的核对及试验窗口的生产写入隔离仍须对应现场证据。
- 原包测每模式一次 500 行首查、25 次热查和 12 组四路并发。单次首查无需推算 P95/P99，顺次 OFF/ON 结果应保留。100 行，成对冷试轮换，高频重复和不同域名，Worker 异常与排队，以及至少 30 分钟的稳定性需要独立现场用例。
- J4 包入口和应用验签在原包内执行。隔离浏览器的私用访问、隐私零图标请求、受控切换和到期负测需要独立现场证据，保持系统时钟和生产信任配置。
- R1 写入后的重启和 J2 读取同一演练副本由原包覆盖。精确 J2 后续写入、冷备回滚分支和新数据保留边界需要独立证据。禁止用原包状态代替这些子项。
