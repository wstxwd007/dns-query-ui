# Knowledge Lite 生产启动准备

标准入口 `node server.mjs` 和容器 CMD 使用同一接入。默认关闭。启用需同时设置
`DQI_KNOWLEDGE_ENABLED=1`、`DQI_KNOWLEDGE_AUTHORIZATION_SHA256` 及现有应用登录。
现有 Core/v1 统一签名源也需已启用并加载。
摘要变量固定已签授权文件的确切字节。授权来自由现有 Publisher v2 所有者根签署的独立
Lite 文档，且必须绑定当前已接受的 v2 显示代际。现有 v2 Publisher 封套仍仅覆盖原四库。

目录在 `CONFIG_PATH` 所在的目录下，容器默认前缀为 `/data/dqi-publisher-v2/`。

```text
commissioning.json
state.sqlite
dqi-publisher-v2-trust.json
active/
  dqi-publisher-v2-envelope.json
  dqi-display-v2-index.json
  knowledge-authorization.json
  bundle/
    manifest.json
    runtime.sqlite
    entities.sqlite
    assets.sqlite
    provenance.sqlite
  knowledge-lite/
    knowledge-r2.sqlite
    lexicon-r2.json
    psl.dat
```

由所有者认可的 Publisher 安装流程先校验并持久提交 v2 代际。保持安装目录和信任配置
受控。Knowledge 启动只读打开这个状态，独立核对根信任、发布者签名、四库文件摘要及
Lite 来源准入，之后才打开读取器。标准启动不会初始化、写入或回滚 Publisher 状态，
也不会下载资料。正式 Lite 权利确认和根签发仍待所有者授权。Full 保留研究用途。

授权或已接受状态缺失时，日志服务照常启动，Knowledge 详情不可用。已启用时，每次详情
请求复核撤销、有效期与代际身份。启用条件失效后停止提供详情。切换签名代际后重启读视图。
完全 Unknown 才能查询知识，任一 Core、v1、v2 匹配、有歧义或本地已识别标签都会阻止
研究补充。详情凭证和事件主机均由服务端验证。列表只读取内存可用状态。离线隔离入口
继续供研究和定向测试使用。

停止使用 Lite 的操作是将 `DQI_KNOWLEDGE_ENABLED` 设为关闭并重启 UI。保留所有者
Publisher 接受状态、撤销和序列记录。现有生产环境无需因本次准备发生变更。

`vendor/dqi-v2` 使用 DQI 对应源码的只读消费者版本。来源和导入调整见该目录 README。
