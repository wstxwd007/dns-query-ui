# R3.2 性能修正版：独立验证与复现

全是合成/保留地址，禁止替换为家庭原始日志后上传。核心候选验证只需Node24与Python；运行真实DuckDB基准还需本包锁定的 @duckdb/node-api。可在独立Docker中npm ci --omit=dev，不接触生产容器或/data；无需在NAS宿主安装Node。

独立包包含baseline/candidate两个后端快照（原生HTTP/Worker/DuckDB/Parquet/SQLite与生产资产）、两个profile及旧新兼容候选、Node/Python核对器、固定旧行为实现、合成发生器、测量/汇总脚本、完整日志和两轮原始性能。完整Svelte源码另在应用源码ZIP；后端快照不是新的生产部署包。

先 `sha256sum -c SHA256SUMS`，然后 `node validate.mjs` 核对v033/v040/v041六份bundle、229/72黄金合同及1,861/1,231/1,331跨语言oracle。来源辅助黄金/holdout不等于独立人工准确率。

后端复现可在各快照目录执行 `npm ci --omit=dev`；主目录运行配对发生器（固定日期、同Worker、交替AB/BA）：

```sh
node candidate/tools/dqi-r321-paired-benchmark.mjs /本机绝对路径/paired-1.json 10000 12 1
node candidate/tools/dqi-r321-paired-benchmark.mjs /本机绝对路径/paired-2.json 10000 12 2
node candidate/tools/dqi-r321-paired-benchmark.mjs /本机绝对路径/paired-3.json 10000 12 3
node candidate/tools/dqi-r321-paired-benchmark.mjs /本机绝对路径/paired-large.json 100000 8 4
```

完整HTTP对照（时间参数须用本次运行之前的当前UTC时间，并且旧新六次使用同一值，留在本机）：

```sh
node candidate/tools/dqi-r321-http-benchmark.mjs /本机绝对路径/baseline /本机绝对路径/http-baseline-1.json 2026-11-03T04:00:00.000Z
node candidate/tools/dqi-r321-http-benchmark.mjs /本机绝对路径/candidate /本机绝对路径/http-candidate-1.json 2026-11-03T04:00:00.000Z
```

日期为格式示例，HTTP复现时须改为当次当前UTC，不可沿用过期日期导致6h空数据；工具会拒绝空fixture。第二轮反转新/旧进程顺序，第三轮恢复旧/新，文件名按2/3递增。脚本只创建临时本机库并监听127.0.0.1随机端口，不支持远程HTTP地址。每个warm reuse检查响应头，MISS另列，不伪称热HIT。预热样本独立存储；不清空OS缓存，不代表磁盘冷启动。

将新结果放入新目录后，用 `python3 summarize_performance.py --directory /本机绝对路径/结果目录 --output /本机绝对路径/新汇总目录` 汇总。配对必须同固定输入，HTTP必须同截止；原始输入SHA/代码SHA、完整业务等价、计数、查询数3、CPU/RSS解释均可追溯。不删离群点，不将两种方法拼成总体加速率。

`performance-final`为本次最终代码，`performance-initial`为第一轮仅参数/扫描优化，后者有回归且不充当最终通过证据。真实QNAP、真实Docker运行、独立人工准确率、私有GitHub在线、真机视觉均NOT TESTED。当前DQI数据和许可审计沿用原R3.2，未签名数据不参与安全判断。

受控交替HTTP可运行 `node candidate/tools/dqi-r321-interleaved-http.mjs /旧快照绝对路径 /新快照绝对路径 /本机绝对路径/trial-1.json 1 <同一当前UTC截止>`，其后trial-2/3使用相同截止；两个服务只绑定本地随机端口，串行AB/BA，输出留本机。汇总先运行summarize_performance.py，再 `python3 summarize_interleaved.py --directory /本机绝对路径/interleaved --output /同一新汇总目录`。第一轮历史数据保留其原汇总，不用最终脚本冒充重算。

比较策略：已存最终性能记录使用当时严格JSON哈希。包内工具为小样本补充仅“排序键完全并列客户端”的归一校验；所有字段保留，非并列顺序仍比较，运行时API不参与归一。归一在耗时采样停止后执行，未改写历史时延/哈希记录。
