# DNS Query UI R8-R6 Unified Full R4（QNAP Candidate）

## 本地读取链路

固定 GitHub 私有仓库 `wstxwd007/dns-query-intelligence` 的 `releases/latest` → 获取 Release index → 比较 `releaseTag` → 如有更新才从受信任 CDN 下载单个 `dqi-unified-full.zip` → 完整 ZIP SHA-256、固定文件清单、双库身份和 SQLite 语义校验 → 原子切换 `/data/dqi-unified/full`，保留 `.previous-full`。

启动后 5 秒检查；成功后约 24 小时再检查，失败后按 10 分钟 / 30 分钟 / 2 小时 / 6 小时退避重试。失败保留旧库，不影响 Technitium 采集。

应用目录和核心 DNS 证据来自同一个 Release 版本，设备行为页面只附加候选证据比较，继续使用原有 Behavior 查询及字段结构；失败自动回到旧版离线 DQI / 内置分类；**不修改儿童守护或风险评分**。

## 本地镜像构建（只构建，不升级）

把完整源码 ZIP 上传 NAS `/share/Public`，解压进入目录后执行：

```sh
sha256sum -c SOURCE-SHA256SUMS >/dev/null || exit 1
export R32_CONTAINER=dns-query-ui
export R32_SERVICE=dns-query-ui
export R32_IMAGE=dns-query-ui:4.11.27-r8-r6-unified-full-r4-candidate
DOCKER_BUILDKIT=0 sh tools/qnap-dns-r32.sh build
```

构建成功应该看到 `IMAGE_RUNTIME_IMPORTS=PASS`、`IMAGE_DQI_RELEASE_SOURCE=PASS`、`IMAGE_DUCKDB_NATIVE=PASS`。这些必须以 QNAP 实际输出为准，不可把源码测试冒充镜像测试。QNAP 先前曾出现 Docker/ZFS 缓存引用缺失问题，若再次出现，不要在生产机上盲目运行 `docker system prune -a` 或 `zfs destroy`。

正式替换容器前，保留原镜像、原 `/data` 挂载、macvlan、环境变量、Token 文件和所有运行参数，按原 Container Station/Compose 配置备份后只替换 image。不要因本功能重建 DNS 快照或迁移 SQLite Schema 4111。

## QNAP 上线后只读检查

```sh
docker exec dns-query-ui node -e '
(async()=>{
for(const p of ["/api/dqi/unified/status","/api/dqi/unified/remote-check"]){
 const r=await fetch("http://127.0.0.1"+p,{signal:AbortSignal.timeout(30000)});
 console.log(p,r.status,JSON.stringify(await r.json(),null,2));
}
})().catch(e=>console.error(e.message));'
```

`loaded=true`、`current.corePreviewVerified=true` 代表双库已通过本地候选完整性校验；`lastOnlineSuccess.releaseTag` 与 `remote-check.releaseTag` 相同时，无需再次下载。手动按钮在符合局域网同源约束时可用，GitHub PAT 只存在服务端 `/data/dqi-github.token`。

## 风险与边界

- GitHub Release 是持久版本化来源，但依然只有 `candidate_only=true`、`signed=false`，未通过正式可信发布者签名。
- `full` 是统一分发包（内部两份 SQLite），不是强行合并表结构。这样可保留老 DQI Schema 2 与 App Schema 1 的职责边界。
- 外部规则和 App 元信息不会直接产生确证 App 使用时长、流量、风险判定。共享云服务和 CDN 需要谨慎解释。
- 本轮源码构建环境只有 Node 22，未执行正式 Node 24 / Docker/QNAP 实机测试。
