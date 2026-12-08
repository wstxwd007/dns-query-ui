# EM-2 QNAP 隔离验收

真实 QNAP 隔离验收为 **PASS**，以下用于复核或重复隔离演练。以下命令由 QNAP 操作者在本机执行。工具需要 AMD64 Container Station、Docker CLI、Python 3.9 或更新版本，以及持久化私有存储。约 2.1 GB 的备份需要容纳暂存、校验备份和测试卷，预检要求至少为实际展开大小的三倍另加 1 GiB。默认展开上限为 16 GiB，可用 `EM_QNAP_MAX_BYTES` 明确调整。本工具使用磁盘，现有 DQI 512 MiB 门禁仍适用于原有工具。

## 输入

1. 将 Closeout 工具包和其 SHA256 校验文件放在本地私有目录，解包后先执行 `sha256sum -c SHA256SUMS`。
2. 同一目录放置完整的 GitHub OCI artifact ZIP `15940737279.zip`。ZIP 的 SHA256 为 `732d3a04afe39faa81158a17f0adbbe165ed31df1e3763767ab85a6484781bd6`。使用已保存原件，或在到期前从原 Run 下载 `em-oci-index-1`。 [原 OCI artifact](https://github.com/wstxwd007/dns-query-ui/actions/runs/47539103926/artifacts/15940737279)
3. 使用 J2 冷备当时生成的 SHA256 清单。默认冷备目录为 `/share/Container/docker/dns-backup-before-j2-20261205-000159`。输入支持 GNU sha256sum 格式的单一 tar/tar.gz 归档清单或完整数据文件清单。数据根应含 `settings.sqlite`、`dns-hot.duckdb` 和现有归档。通过实际备份清单文件名替换下方 `SHA256SUMS`。
4. 回滚需要 QNAP 本地原 J2 镜像 Config ID `sha256:fabe46f783ab8646212285abbb448f9c9b3439ddde6446cdfc9779747413c520`。若镜像目前离线保存，先从已保留的原制品导入并验证 ID。脚本缺少该镜像时仍完成 EM 检查，并将 J2 回滚标记为 PENDING。

```sh
sha256sum -c SHA256SUMS
sh em-qnap-closeout.sh ./15940737279.zip \
  /share/Container/docker/dns-backup-before-j2-20261205-000159/SHA256SUMS
```

可附加第三和第四个位置参数指定实际备份根目录和持久化工作目录的父目录。工具仅使用新建的 `em-2-closeout.*` 私有目录，以及由脚本创建的容器。导入前验证 ZIP、OCI index、原 manifest、Config、压缩层、解压 diff ID、SBOM 和 Provenance subject。导入后按原 Config ID 启动，以 `--pull=never --network none` 保持隔离。所用 tag 仅为本地显示名。EM 冷备校验、恢复、查询、合成写入、SIGTERM、重启读取都通过后，才在同一可丢弃测试卷上用精确 J2 镜像读取该写入并安全退出。

`status.txt` 给出实机结论。退出码 3 表示 EM 通过且原 J2 镜像缺失，回滚待验。失败时保留私有证据目录和隔离数据。仅提供需要人工复核的脱敏摘要，原始日志、备注、凭据、数据目录及完整备份清单始终留在 NAS。新一轮结果以实际执行回执为准。

## 实机容量与 Python 兼容性

默认解包上限为 16 GiB，`EM_QNAP_MAX_BYTES` 支持在 128 GiB 上限内显式调整。工具从备份文件逻辑大小计算所需磁盘，预留三份实际逻辑容量和 1 GiB，输出 `BACKUP_LOGICAL_GIB`、`REQUIRED_DISK_GIB` 和字节级回执。真实 J2 冷备实测为 6.11 GiB，QNAP 回执要求 19.32 GiB。

宿主 Python 通过标准库及 gzip round-trip 自检时直接使用。标准库残缺时，用 `EM_QNAP_PYTHON_IMAGE` 指定一份已在 NAS 准备好的 Python 3.9+ AMD64 镜像，必须使用本地 Config ID 或 digest 引用。辅助容器采用只读输入及独立可写验收目录、断网和 `--pull=never`。可用 `EM_QNAP_CPUS`、`EM_QNAP_MEMORY` 调整隔离容器上限，默认 2 CPU 和 4 GiB。失败时回收失败容器，留存状态、退出/OOM 及已生成回执。

```sh
sh em-qnap-closeout.sh --cleanup-dry-run /share/ZFS18_DATA/Container/docker/em-2-closeout.XXfIWBXi
```

Dry-run 校验目录身份、已结束状态及容器挂载，只预览该次验收的四项中间数据，不执行删除。原始 OCI、原冷备和验收回执均留存。
