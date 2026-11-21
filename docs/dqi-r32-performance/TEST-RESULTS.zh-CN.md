# R3.2 查询性能优化候选：测试结果

日期2026-11-03。源码基线R3.2 / 88a4e67。最终构建r32-ad5196e1adf1；Node24.22.1 / Svelte5 / Vite7.3.6 / 原锁定DuckDB依赖。

|检查|本轮结果|实际范围|
|---|---|---|
|npm test|**193/193 PASS**，无跳过|含build、release、既有188项及5项新增回归|
|新增真实数据库对照|PASS|40组全部业务JSON，热库/Parquet、全部窗口、原排除/学习/守护|
|规则/参数边界|PASS|同SQL换JSON规则/排除值，exact/suffix、恶意相似后缀、引号、NUL、emoji/孤立代理项、空结果|
|计划缓存生命周期|PASS|最多12、重新绑定/失败恢复、拒绝非SELECT、热写、二次归档、部分保留、重置、关闭|
|并发refresh|PASS|保留旧断言：只进行一次域名扫描，第二请求复用在途计算|
|新旧SQL/候选配对|PASS（语义）|三轮固定输入、同Worker AB/BA，每格每版36样本，10万条扩展|
|独立源码HTTP|PASS（统计/功能），性能WARN|每格每版45次refresh/45次reuse，响应头逐次记录，MISS另列|
|受控交替HTTP|PASS（统计/正式决策），性能WARN|三轮同输入，每格每版30次refresh；不丢不利样本|
|完整性能|**WARN，未完成生产验收**|各方法全部正/负变化见PERFORMANCE与JSON|
|DQI不变源码重新测试|**74/74 PASS**|未修改DQI源码、数据库、规则或pin；非新准确率结论|
|清洁前端重建/发布|PASS|同锁定依赖，public/index、JS、CSS、build.json逐字节相等|
|源/生产指纹|PASS|源码、生产资产及health build/ui字段匹配；见source-public-consistency.json|
|兼容审计|PASS|server、所有src界面、package/lock/Docker、DQI/采集/守护等指定文件逐字节未改|
|解包/清单/候选核对|最终交付根目录archive-verification.json|源码与独立验证ZIP在封装后再次验证|

最终完整日志随验证包交付。第一轮仅参数/扫描优化的性能数据独立保留；新增计划缓存后重新测量，最终结果使用最终代码SHA。旧测试拦截点按新内部只读方法更新，原逻辑断言不删除；启动期间视图重建会合法失效计划，缓存命中测试在初次维护后检查。

**NOT TESTED：** 真实QNAP数据/性能预算/长时间运行/首启升级回滚、Docker构建与运行/架构、私有GitHub在线根因、独立人工准确率、真实浏览器/手机/平板视觉。没有连接生产，没有镜像/Release/Artifact发布，没有实际家庭DNS/IP/设备信息输入。

复现：完整源码 `npm ci && npm test && npm run verify:release`；独立验证包 `node validate.mjs`；性能复现见VERIFY.zh-CN.md。强制refresh是应用响应缓存旁路，不是OS磁盘冷启动，P95不是显著性证明。

小样本并列顺序补验：1,000条数据的两个客户端排序键完全相同，旧新实现可能以不同顺序返回。验证仅对完全并列组按clientIp归一，逐设备字段一致；新增断言保证计数修改和非并列顺序改变不能被掩盖。运行时排序未改。
