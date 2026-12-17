# web-fetch 多后端融合与动态路由（与 web-search 同构）

> 状态：**已实现**（2026-11-30）。按 [web-search 多后端与动态优先级](web-search-backends-policy.md)
> 的结构，为 web-fetch 增加并行融合（`@coridis/web-fetch-multi`）与动态路由
> （`@coridis/web-fetch-policy`），`presets/standard.yml` 默认 `fetchProvider: policy`。
>
> 依据：[`@coridis/web`](../packages/web/web/src/index.ts)、`@coridis/web-fetch-*` 各 provider、
> [`presets/standard.yml`](../presets/standard.yml)。

## 0. 结论

web-fetch 与 web-search 采用同一套骨架：

| 层 | search | fetch（本文） |
|---|---|---|
| Provider 集合 | deepseek / tavily / serper | deepseek / tavily / http |
| 融合 | `web-search-multi`：并发、结果集去重合并 | `web-fetch-multi`：并发、选取信息量最大的成功结果 |
| 路由 | `web-search-policy`：按 query 类别 | `web-fetch-policy`：按 URL 类别 |
| seam 访问 | `web.searchWith(id, req)` | `web.fetchWith(id, req)` |
| 配置入口 | `web.config.searchProvider: policy` | `web.config.fetchProvider: policy` |
| memory | `search-policy.json` | `fetch-policy.json` |

两个 policy 都是**路由服务**（`ctx.searchPolicy` / `ctx.fetchPolicy`），不是 provider 链：
它们不 import 任何 provider 包，运行时通过 seam 的 `*With` 方法调用兄弟 provider。

## 1. 与 search 的关键差异

### 1.1 融合语义

search 的多个后端返回**不同的候选集**，所以需要合并去重；fetch 的多个后端抓的是
**同一个 URL**，内容重复且长度不同。因此 `web-fetch-multi` 不拼接，而是选优：

```text
quality = 0.7 * min(len(text), 20000)/20000
        + 0.2 * (title 非空 ? 1 : 0)
平手时按 backends 配置顺序取前者
```

`tolerateFailures: true` 时单个提取器失败不影响结果；全部失败才报聚合
`WEB_UPSTREAM_ERROR`（消息列出每个后端的失败原因）。

### 1.2 分桶依据

search 按 query 文本分类；fetch 按**目标 URL** 分类（host + path 规则，零模型调用）：

| 类别 | 规则（任一命中） |
|---|---|
| `academic` | host 属于 `arxiv.org`/`doi.org`/`pubmed`/`ieee.org`/`acm.org`/`scholar.google.com`/`springer.com`/`sciencedirect.com`，或 `*.edu`，或 path 含 `/paper` `/doi/` `/publication` `/preprint` |
| `news` | host 属于 `reuters.com`/`apnews.com`/`bbc.*`/`cnn.com`/`nytimes.com`/`theguardian.com`/`xinhuanet.com`/`sina.com.cn`/`36kr.com`/`techcrunch.com`，或 host 含 `news`，或 path 含 `/news` `/article` `/press` `/story` |
| `tech` | host 属于 `github.com`/`gitlab.com`/`stackoverflow.com`/`npmjs.com`/`pypi.org`/`nodejs.org`/`developer.mozilla.org`/`docs.python.org`/`kubernetes.io`，或 `docs.*`，或 path 含 `/docs` `/api` `/reference` |
| `general` | 其余（含非法 URL） |

表序即优先级；类别只影响路由，不下发到 provider 或模型。

## 2. 指标与评分（fetch 版）

每个 **（URL 类别, 提取器）** 对维护指数衰减计数：

```ts
interface ProviderStats {
  samples; hit; empty; errors; rateLimited; reFetch
  latencyEmaMs; lastSampleAt; lastHitAt; lastRateLimitAt
}
```

| 信号 | 定义 |
|---|---|
| `hit` | 抓取成功且正文 `trim()` 非空 |
| `empty` | 抓取成功但正文空白（视为半罚，同 search 的空结果） |
| `errors` | 抛出的 `WebError`（非 429） |
| `rateLimited` | `WEB_RATE_LIMITED`，触发 30s 冷却 |
| `reFetch` | 同一 URL（去 hash、host 小写）在 120s 内被再次抓取 → 上次提取器记负样本 |

评分与 search 完全同构：

```text
denominator = max(samples, 5)
score = base + 2*hit/den - 1.5*empty/den - 2*errors/den
      - 4*rateLimited/den - 1*reFetch/den
      - 0.5*min(1, latencyEmaMs/5000)
      + 0.75（最近 burstMs=5s 内命中过）
```

选择算法也一致：冷却过滤 → 冷启动（任一候选衰减样本 < 3）均匀 → `exploration<=0` 取最高分
→ 否则 softmax 抽样（默认 0.15）。

**失败回退（fetch 特有）**：与 search 的「显式失败」不同，单页抓取换后端成本低，因此
fetch policy 支持有界回退 `fallbacks`（默认 1）：选中的提取器失败时，先记录错误样本，再从
剩余候选中重新选择（不重复已试后端、不重复计重抓惩罚），最多多试 `fallbacks` 次；全部失败
才抛出最后一次错误。这样单个提取器拒绝某站点（例如 Tavily `Failed to fetch url`）不会让
`web_fetch` 直接失败。

## 3. 包结构

```text
packages/web/web-fetch-multi/
├── src/index.ts        # name='web-fetch-multi'，扇出 + pickBest
└── tests/fetch-multi.spec.ts

packages/web/web-fetch-policy/
├── src/
│   ├── index.ts        # name='web-fetch-policy'，provide ctx.fetchPolicy，事件、节流落盘
│   ├── engine.ts       # 衰减统计、评分、冷却、重抓指纹、softmax（纯逻辑）
│   ├── classifier.ts   # §1.2 URL 分类
│   └── store.ts        # fetch-policy.json 读写（原子写、损坏兜底）
└── tests/
    ├── classifier.spec.ts
    ├── engine.spec.ts
    ├── store.spec.ts
    └── policy.spec.ts
```

seam 扩展（`packages/web/web/src/index.ts`）：`fetchWith(providerId, request)`、
`WebFetchPolicy`、`ctx.fetchPolicy?`，以及 `fetchProvider: 'policy'` 委托（未挂载时报
`WEB_PROVIDER_CONFIGURED_MISSING`）。`fetchPolicy` 是可选服务，运行时通过
`ctx.reflect.get('fetchPolicy')` 读取（属性读取会被 cordis 的 inject 规则拦截），
与 search 侧 `ctx.reflect.get('searchPolicy')` 一致。

## 4. 组装与配置

```yaml
plugins:
  - id: web-fetch-deepseek
    name: '@coridis/web-fetch-deepseek'
    config: { apiKeyEnv: DEEPSEEK_API_KEY, timeoutMs: 30000, maxRetries: 1 }

  - id: web-fetch-tavily
    name: '@coridis/web-fetch-tavily'
    config: { apiKeyEnv: TAVILY_API_KEY }

  - id: web-fetch-multi
    name: '@coridis/web-fetch-multi'
    config: { backends: [deepseek, tavily, http], tolerateFailures: true }

  - id: web-fetch-policy
    name: '@coridis/web-fetch-policy'
    config: { candidates: [deepseek, tavily, http], exploration: 0.15, persist: true }

updates:
  - id: web
    config:
      fetchProvider: policy  # policy | multi | deepseek | http | tavily
```

静态回退：`fetchProvider` 改回任意提取器 id 即可；`multi` 并行融合；`http` 不需要 key。

## 5. Memory

- 文件：`${CORIDIS_DATA_DIR}/fetch-policy.json`（`dsh` 导出 `CORIDIS_DATA_DIR=<repo>/.dsh`；
  未经 dsh 启动回退 `<cwd>/.coridis-home`）。`search-policy.json` 与 `fetch-policy.json`
  同目录、互不影响。
- 内容：仅数字聚合 + 时间戳，**不含 URL、正文、路径或 key**；可随项目目录整体迁移。
- 行为：5s 节流 + dispose flush；临时文件 + rename 原子写；损坏/版本不符改名
  `*.corrupt-<ts>` 后从零开始，启动不失败。

## 6. 测试与验证

测试（全部离线）：`web.spec.ts` 覆盖 `fetchWith` 与 policy 委托；`fetch-multi.spec.ts`
覆盖扇出、选优、部分失败、全失败聚合、自引用校验；`fetch-policy/tests/*` 覆盖 URL 分类、
冷启动/择优/空正文半罚/429 冷却与恢复/类别隔离/重抓惩罚/衰减/探索、失败回退与
`fallbacks: 0`、store 往返与损坏兜底、插件路由与 dispose 落盘；`tests/presets.spec.ts`
覆盖 standard 组装。

结果：`npm run typecheck`、`npm test`（50 文件 / 294 测试通过）、`npm run build` 通过。
boot 冒烟（standard preset，`CORIDIS_DATA_DIR` 指向临时目录）：

```text
fetchProvider: policy
fetch providers: [ http, deepseek, tavily, multi ]
fetch policy mounted: true
choice: {"cls":"academic","providerId":"tavily"}
snapshot: {"academic":{"tavily":{"score":-0.4,"samples":1,"cooling":false}}}
memory: .dsh/fetch-policy.json 已写入 academic/tavily 聚合
```

## 7. 与 search 的关系

两个 policy 目前**独立实现**：评分口径（结果集 vs 单页）、分桶依据（query vs URL）、
重试反馈（重搜 vs 重抓）不同，共享一套设计语言而非共享代码。若后续两份引擎继续趋同，
可抽取共享 core（例如泛化 `stats/score/store`），但需要同时迁移两边的测试。

## 8. See also

- [web-search 多后端与动态优先级](web-search-backends-policy.md)
- [web-search 设计与 DeepSeek 接入](web-search-design.md)
- [capability seams](capability-seams.md)