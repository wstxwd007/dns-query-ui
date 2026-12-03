# DQI 联合日志展示候选 J1

- 冻结 UI 主基线 2559052280a7afca9cea200c642a2281bf3bd3fb / Tree 9fe6a7ba5d43bc8c2c8724ad23cffc7753436151。
- 可选 `display/identity-preview.json` 必须在已验证 Unified manifest 内，并通过现有 owner-pinned Publisher Channel；未签名、过期或无数据均不生成新日志展示字段。
- `DQI_LOG_DISPLAY_PREVIEW=1` 是独立的候选展示开关，默认关闭；还需现有 DQI 下载/验证配置。仅已验收的临时签名 QA 内容包用于联合测试，禁止部署至生产。
- `/api/query` 只在分页结果添加可选 `dqiDisplay`，不会改写 `serviceDisplay`、DNS 查询数据、统计、排除、自定义规则、Guardian 或风险评分。最多 500 行、去重、单批在途、250ms 响应等待上限；失败回退到原列表。旧内容无扩展时不变。桌面和移动日志共享 `DqiLogDisplay`；隐私模式隐藏该字段，Logo 仅复用已校验的品牌资产。
- 已知限制：首个冷 Worker 可能超时而不显示；R2 仍是展示证据，不能推断 App 使用。实际渲染和 QNAP 性能尚未验收。旧 UI 不兼容新扩展内容，正式发布必须另行批准。
- `npm ci && npm run check && npm test` 必须使用 Node 24。当前开发环境无法取得依赖、未重建 public；源码包不是可直接使用的预构建 UI。完成本地构建后应单独核验生成资产与构建指纹。
