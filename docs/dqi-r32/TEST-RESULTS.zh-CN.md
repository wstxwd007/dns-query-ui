# R3.2 测试结果

所有 PASS 来自本轮实际运行；旧基线与新代码分开。Node v24.22.1 / Linux x64；锁定 Svelte5/Vite7.3.6，未升级依赖。Python 使用当前本地解释器，无外部依赖。

| 检查 | 结果 | 证据/限制 |
|---|---|---|
| 外层/嵌套交接 SHA256SUMS | PASS | OPENING-AUDIT，原附件为唯一起点 |
| R3.1 应用重新运行 | 174/174 PASS | baseline-app.log |
| R3.1 DQI 重新运行 | 66/66 PASS | baseline-dqi.log |
| 最终 npm test（含 build/release） | **188/188 PASS** | app-final-tests.log；无跳过 |
| 最终 DQI Python | **74/74 PASS** | dqi-final-tests.log；无跳过 |
| 独立验证包 Python 全量 | **74/74 PASS** | standalone-python.log |
| npm ci / build / verify:release | PASS | npm-ci.log、app-final-tests.log、release-final.log |
| public 与清洁源码重建 | PASS | source-public-rebuild.json；同锁定已安装依赖，index/JS/CSS/build.json 逐字节相等 |
| Docker UI COPY 输入指纹 | PASS（静态） | docker-context-fingerprint.json；不是 Docker build |
| 独立 Node/Python 六 bundle | PASS | standalone-final.log；v033/v040/v041 各 full/cn |
| Python/Node oracle | 1,861 +1,231 +1,331 PASS | 原始 evidence、结果、边界、快速投影；不等于准确率 |
| 黄金合同 | 旧229、新72 PASS | 新72跨两个profile共144断言；来源辅助dev/holdout，不是盲测 |
| DQI 离线重建 | PASS（语义身份） | offline-dqi-rebuild.json；来源固定，SQLite/manifest等物理 SHA 随生成时间变化 |
| 11宽度×2主题交互 | PASS（DOM/CSS合同） | app-final-tests；不计算浏览器布局 |
| 六区唯一主面板/默认/方向HomeEnd | PASS（DOM） | 实际 Svelte 编译组件，无伪造趋势 |
| 内联依据默认关闭/空入口/隐私/旧请求取消 | PASS（DOM/HTTP合同） | 含切项目后旧 Promise 不能回填 |
| Logs/设置五分区/Guardian/返回/口径旧回归 | PASS（既有自动测试范围） | 不冒称生产设备操作通过 |
| 完整本地应用预览 | PASS（HTTP smoke） | 真实生产资产+合成behavior API、4111、actual=total-blocked、正常退出清理 |
| QNAP helper | PASS（sh语法/help/stub） | 不调用实际 Docker/NAS；仅image override/备份前提/拒绝路径 |
| 自建 feature.cfg 授权适配器 | PASS | oaf-own-example.log，exact1条、0600；URL/通配/端口/载荷/缺授权反例拒绝 |
| 11,100条合成全量聚合 | PASS（框架） | synthetic-validation.log、COVERAGE；热库+Parquet、原5类排除、四份候选同输入 |
| 三轮最终代码同机性能 | **WARN** | PERFORMANCE/performance-comparison；所有正负变化公开，非QNAP |
| 最终ZIP/内部SHA/候选清单 | 见完整交付包根目录 archive-verification.json | 交付前解包验证，无node_modules/.git/pycache/真实日志 |

**NOT TESTED，不得转写成 PASS：** 真实 QNAP 24h/7d 加权覆盖、独立人工 precision/FPR/新增规则误归属、生产性能预算与 CPU 架构、真实首启/升级/回滚、Docker build/运行、真实手机/平板/PC截图与触控/旋转/滚动/安全区/屏幕阅读器、私有 GitHub在线权限和 artifact_list 故障根因。没有发布/上传远程产物，没有真实家庭 DNS/IP/设备数据输入。

性能结果含超5%回归，保留 WARN；没有为通过而改默认profile、放宽匹配、减少统计分母或启用候选安全判断。真实数据工具默认拒绝无授权/不完整导出，独立标注未提供时精度字段保持 null/NOT TESTED。首次集成发现的旧 UI 源码断言已按新语义更新，FakeDOM 节点归属修正以正确测试焦点；最终全量无失败，不通过删除旧 golden/oracle 获得结果。

复现：应用 `npm ci && npm test && npm run verify:release`；DQI `python3 -B -m unittest discover -s tests -v`；独立包 `node validate.mjs`；本地 UI 与 NAS 命令见相应中文说明。
