# API、语义与候选状态

## 访问与字段

| 接口 | 认证/门槛 | 新增/返回字段与限制 |
| --- | --- | --- |
| GET `/api/dqi/status` | 现有 Basic | enabled、mode、isolatedAvailable、production、active、profiles、reasonCode；仅返回缓存元数据，默认未加载，不泄露文件路径/令牌 |
| POST `/api/internal/dqi-intelligence` | 复用 R1：显式隔离标志、私有路径、真实 Basic、32+ token、socket/Host 均 literal loopback、无 Origin/转发头、30 分钟内 | 只接受 `{action:"enable",profile:"cn-priority"\|"full"}`、`{action:"disable"}`、`{action:"rollback"}`；无 SQL/路径/公钥输入 |
| GET `/api/behavior?window=6h\|24h\|3d\|7d` | 现有 Basic | 旧字段保持不变；启用时仅附加 root `dqiOverlay` 和代表域名 sample `.dqi` |
| GET `/api/behavior/client/:clientIp` | 现有 Basic | 同一批 Behavior 结果派生，root 可选 `dqiOverlay`，client 中代表 sample 可选 `.dqi` |
| POST `/api/dqi/evidence` | 现有 Basic 且隔离证据已启用 | body 仅 `{domain:"jd.com"}`；规范化单域名，每分钟最多 60 次，最多 100 条完整 evidence；超限拒绝；无 SQL |

控制接口无法从 LAN 直接启用候选。`/api/dqi/status` 和 evidence 仍沿用原应用 Basic 机制，后者仅在成功进入隔离模式后可用；不是生产加载入口。状态 reasonCode 是稳定脱敏代码，不回显私有路径或异常 SQL。

profiles 项包含 profile、status（not-configured/not-loaded/available/active/unavailable）、可用时 sourceCommit、classificationId、buildId、recordCount、updatedAt、profileSha256、taxonomySha256、integrityVerified=true、authenticated=false、signed=false、candidateOnly=true。默认关闭不扫描来源，因而来源统计在首次隔离加载后可见。

正常附加结果示例：

```json
{
  "dqiOverlay": {
    "enabled": true,
    "status": "ok",
    "profile": "cn-priority",
    "classificationId": "dqi-class-…",
    "enrichedDomains": 8,
    "elapsedMs": 0.12,
    "cacheKeysIncludeOverride": true
  },
  "sample": {
    "domain": "jd.com",
    "count": 3,
    "dqi": {
      "status": "resolved",
      "primaryService": "JD",
      "primaryCategory": "shopping",
      "associatedServices": ["JD"],
      "purpose": "unknown",
      "matchedEvidenceCount": 1,
      "profile": "cn-priority",
      "classificationId": "dqi-class-…",
      "integrityVerified": true,
      "authenticated": false
    }
  }
}
```

上例是字段说明，计数/耗时为示意，不是覆盖率或实测报告。精确实际字段由 `dqi-behavior-overlay.mjs` 定义；`local-benchmark.json` 才是本机实际数值。故障状态为 unavailable，超样本预算为 capacity-limited；关闭时不附加 DQI 字段。

原始依据接口使用原 Python 的 snake_case 结果字段：domain/status/primary_service/primary_category/purpose/associated_services/strongest_services/matched_evidence_count/unique_service_count/threat_evidence_count/taxonomy_sha256/evidence。每条 evidence 保留 domain/match_mode/evidence_kind/category/service/purpose/source_id/confidence/first_seen/expires_at/upstream_ref，默认 Behavior 响应不携带这些完整规则行。

## 匹配与 UI 语义

同域名 exact 优先于 suffix，更多 label 更优先；suffix 只在 label 边界匹配。父子服务按明确层级求叶节点，互不包含的并列服务 ambiguous，不强选主服务。无证据 unmatched，中性；非法名称 invalid，中性。purpose 默认 unknown，父后缀的具体用途不自动向子域传播。现有 catalog/学习/本地显示归属保留，DQI 只补充“可能关联”。

UI 使用“样本列表 → 点击选中 → 右侧属性/依据”的设备分析结构，移动端上下堆叠，借鉴 UniFi 的信息组织方式；没有复制其代码、素材或商标。只出现在设备 Behavior 详情的“服务”面板及原“分析与规则”设置类。未扩展首页或 Logs。只有点击“展开原始依据”才请求细节；隐私模式隐藏域名与规则引用。

| 概念 | 本轮含义 | 不能推出 |
| --- | --- | --- |
| 来源完整性 | 文件清单/hash、内容身份、profile/层级组合通过 | 发布者可信 |
| 来源真实性 | 需要可信签名，本轮未通过 | hash 相同即真实 |
| 分类准确率 | 需独立标注验证，本轮无此结论 | resolver 对照通过即语义准确 |
| 覆盖率 | 需真实 DNS 分母/域名或查询权重，另行本机验证 | 新增 provider 就提高健康率 |
| 风险证据 | 原系统独立规则保持 | DNS 查询说明正在使用应用或危险 |

## 状态图

```mermaid
flowchart TD
  A[默认关闭] --> B{隔离门槛通过}
  B -->|否| A
  B -->|是| C[来源校验与 staging]
  C -->|失败| D[拒绝新候选]
  C -->|通过| E[原子指针与只读 reader]
  E --> F[附加服务证据]
  E -->|切换| C
  E -->|显式回退| G[复验上一 release]
  G --> E
  F -->|禁用、超时或会话到期| A
  D --> H[原内置识别继续]
  A --> H
```

校验失败时，尚未切换的旧有效 reader 可继续；超时/活跃文件变化等致命错误则停用整个外部证据层。上一 release 不删除。启动不从指针自动激活。

```mermaid
flowchart TD
  P[生产启用请求] --> Q{schema、非候选、非样本}
  Q -->|未通过| R[拒绝]
  Q -->|通过| S{固定发布者公钥与签名}
  S -->|未通过| R
  S -->|通过| T{授权与真实性能验收}
  T -->|未通过| R
  T -->|通过| U[未来生产放行实现]
```

目前公钥表为空且生产入口硬关闭，最后一步尚未实现；不是图示全部已完成。没有 env 或 HTTP 参数能替换公钥。
