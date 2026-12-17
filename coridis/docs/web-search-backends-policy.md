# web-search 多后端接入与动态优先级设计（Serper、Tavily、DeepSeek）

> 状态：**已实现**（2026-11-26 起草，2026-11-30 完成）。Serper backend、静态扇出
> （`web-search-multi`）与动态路由层（`@coridis/web-search-policy`：查询分桶、质量评分、
> 重搜惩罚、429 冷却、memory 持久化）均已落地，`presets/standard.yml` 默认使用
> `searchProvider: policy`。实现细节与偏差见文末 [§10 实现记录](#10-实现记录)。
>
> 现有依据：[web-search 设计与 DeepSeek 接入](web-search-design.md)、
> [`@coridis/web`](../packages/web/web/src/index.ts)、
> [`presets/standard.yml`](../presets/standard.yml)、
> [Serper 官网](https://serper.dev/)（2026-11-26 读取）、
> [Tavily 官网](https://app.tavily.com/home)（已实现，见 `@coridis/web-search-tavily`）。

## 0. 结论速览

1. **后端接入继续走「一厂商一 provider 包」**：新增 `@coridis/web-search-serper`，
   Tavily 已存在、DeepSeek 已存在，三个后端注册进同一个 `ctx.web` registry。
2. **动态优先级加在 seam 之上，不改 tool 和 agent-loop**：新增
   `@coridis/web-search-policy` 作为独立路由层，配置 `web.config.searchProvider = policy`
   时由它按实时指标选择后端；不配置时退化为现状的静态选择。
3. **指标闭环**：每次搜索的结果质量、延迟、错误、限流都作为样本写入热数据，用
   衰减加权评分选出下一个后端；支持「短时命中加成」和「限流冷却」。
4. **按查询类别分桶**：学术/新闻时效/技术/通用等类别各自维护评分。例如学术类长期
   数据中 DeepSeek 的无效检索次数最少 → 学术类请求自动倾向 DeepSeek，其他类别不受影响。
5. **热数据持久化（memory 形式）**：分桶统计落盘到 `.coridis-home/search-policy.json`，
   下次启动读取并按时间衰减续用，形成「记录 → 读取 → 更新 → 改善选择」的闭环。
6. **可退可回**：任何时刻都能把 `searchProvider` 固定回 `deepseek` / `tavily` /
   `serper` 单后端；policy 不改变 `WebSearchRequest` / `WebSearchResult` 契约。

## 1. 目标与非目标

### 目标

- 让 `web_search` 在 DeepSeek Search、Tavily、Serper 三个后端间运行。
- 运行时根据**检索质量**（命中数、摘要有无、是否空结果、错误/限流）与**调用精准度**
  （短延迟命中、重搜率低）自动调整各后端被选中的概率。
- **按查询类别分桶**（学术、新闻、技术、通用）：同一后端在不同类别可持有不同权重，
  例如「学术类 DeepSeek 无效检索最低 → 学术类优先 DeepSeek」。
- **统计跨重启持久化**：热度数据以 memory 文件形式落盘，启动读回、随时间衰减、持续更新。
- 不破坏现有静态选择语义，不修改 `tool-web`、agent-loop、session 的事件契约。

### 非目标（v1 不做）

- 浏览器级搜索能力协商（图片/新闻/分页/站点过滤不做）。
- 多 provider 并发归并去重：已由 `@coridis/web-search-multi`（fan-out provider）显式承载，
  通过 `searchProvider: multi` 启用；policy 层 v1 不做自动 merge/fallback。
- 自动向模型暴露 provider 名称或让它选 provider。
- 用大模型给查询分类：分类器是纯规则/关键词实现，零额外 token 与延迟（见 §4.3.1）。

## 2. 三个后端的事实与映射

### 2.1 接口事实

| 项 | DeepSeek Search | Tavily | Serper |
|---|---|---|---|
| 端点 | `POST https://api.deepseek.com/v1/tools/search` | `POST https://api.tavily.com/search` | `POST https://google.serper.dev/search` |
| 鉴权 | `Authorization: Bearer` | `Authorization: Bearer`（现实现放 body `api_key`） | `X-API-KEY` header |
| 免费额度 | 按成功请求计费 | 1,000 credits/月 | 2,500 次查询（官网宣称，无需信用卡） |
| 响应结果数组 | `results[]`（`title/url/snippet/summary`） | `results[]`（`title/url/content`） | `organic[]`（`title/link/snippet`），另有 `knowledgeGraph` 等 |
| 限流信号 | 429 | 429 | 429（免费档较常见） |
| 赔付特征 | `summary` 600–800 字适合模型 | `content` 全文，需截断 | snippet 较短、来源是 Google 索引 |

### 2.2 Serper 请求映射

| 中性字段 | Serper 字段 | 规则 |
|---|---|---|
| `query` | `q` | 原样传递；非空白且 ≤ Serper 上限（v1 采用 200 码点内不做截断，超长报 `WEB_INVALID_REQUEST`） |
| `maxResults` | `num` | 夹取 1–10（Serper 免费档 `num` 有效上限约 10，v1 固定内部常量，不暴露旋钮） |
| `signal` | fetch `signal` | 与超时合并（同 DeepSeek provider 的 `AbortSignal.any` 方案） |
| — | `gl` / `hl` | v1 不发送，用账号默认 |

### 2.3 Serper 响应映射

| Serper | 中性字段 | 规则 |
|---|---|---|
| `organic[].title` | `title` | 缺失时用 URL 或空串 |
| `organic[].link` | `url` | 必须非空，否则丢弃该条 |
| `organic[].snippet` | `snippet` | 非空才写入 |
| `knowledgeGraph` / `answerBox` 等 | — | v1 忽略 |

Serper 无 `summary` 长摘要，`snippet` 即模型可用的摘要；`tool-web` 已有
`summary → snippet` 回退与 1200 字符展示上限，无需改动。

### 2.4 Serper 错误映射（沿用统一 `WebError`）

| HTTP / 情况 | code | 是否重试 |
|---|---|---|
| 400/413 | `WEB_INVALID_REQUEST` | 否 |
| 401/403（Serper 无 key 时常见 403） | `WEB_UNAUTHORIZED` | 否 |
| 402 | `WEB_QUOTA_EXCEEDED` | 否 |
| 429 | `WEB_RATE_LIMITED` | 是（1 次 / 500ms 退避 / `Retry-After` 上限 2s） |
| 5xx、网络错误 | `WEB_UPSTREAM_ERROR` | 是 |
| 超时/取消 | `WEB_TIMEOUT` | 否 |
| 非 JSON / 结构不符 | `WEB_UPSTREAM_ERROR` | 否 |

与 `web-search-deepseek` 的错误处理表保持一致；Serper 的 403 语义实为
「key 缺失/无效」（Serper 对无 key 请求返回 403），映射为 `WEB_UNAUTHORIZED`。

## 3. 新增包：`@coridis/web-search-serper`

目录结构完全镜像 `web-search-deepseek`：

```text
packages/web/web-search-serper/
├── package.json          # @coridis/web-search-serper；peer/dev: cordis + @coridis/web
├── tsconfig.json         # references ./../web
├── README.md
├── src/
│   ├── index.ts          # name='web-search-serper', inject=['web'], Config, apply
│   ├── wire.ts           # toWireRequest() / fromWireResponse() 纯函数
│   └── provider.ts       # createProvider(): HTTP、超时、重试、错误分类
└── tests/
    ├── wire.spec.ts
    └── provider.spec.ts
```

```ts
export interface Config {
  readonly id?: string          // 默认 'serper'
  readonly apiKeyEnv?: string   // 默认 'SERPER_API_KEY'
  readonly baseURL?: string     // 默认 'https://google.serper.dev'
  readonly timeoutMs?: number   // 默认 30000
  readonly maxRetries?: number  // 默认 1
}
```

请求头 `X-API-KEY`（不是 Bearer），body `{ q, num }`。API key 每次请求时读，不落实例。

## 4. 动态优先级路由层

### 4.1 问题定义

现在 `ctx.web.search` 按 `web.config.searchProvider` 静态选一个 provider。需求是：
把选择权交给实时的质量反馈——「某个后端这段时间命中快、结果好，就多选它；老是空结果、
限流或报错，就降权」。这需要一个**选择器 + 热数据**，但不应该写进 `WebRuntime`（那会让
Definition 变胖）、更不应该写进 provider（provider 之间互不感知）。

### 4.2 方案对比

| 方案 | 形态 | 评价 |
|---|---|---|
| A. policy 注册成 provider（id=`policy`） | policy 实现 `WebSearchProvider`，经 seam 转发并记样本 | 实现最简单，但 provider-内调 seam 会造成「策略既是 provider 又是消费者」，绕开 provider 间禁令，语义易混 |
| B. **独立路由服务 `ctx.searchPolicy`，WebRuntime 委托**（推荐） | `WebRuntime.search` 遇到 `searchProvider: 'policy'` 时委托给 `ctx.searchPolicy.search(request)`；policy 通过新加的 `web.searchWith(providerId, request)` 调用具体后端 | 路由是明确的新角色；WebRuntime 只加一行委托，静态语义不变；policy 可独立测试 |
| C. policy 拦截 `tools/pre-execute` / 包一层 `WebSearchRequest` | 靠事件改写 selection | 无法拿到 provider 引用，且 events 语义是观察/审批不是路由，排除 |

**选 B。** `ctx.web` 需要一个小扩展（见 §4.4）。

### 4.3 指标与评分

每个**（provider, 查询类别）**对维护一组**指数衰减的累计计数**（实现采用累计器而非
固定窗口，便于写入 memory 文件；半衰期默认 5 分钟）：

```ts
interface ProviderStats {
  samples: number        // 参与评分的次数（含重搜惩罚）
  hit: number            // 命中（sources > 0）
  empty: number          // 空结果
  errors: number         // 执行失败
  rateLimited: number    // 其中 429
  reSearch: number       // 被判定为无效检索
  sourceSum: number      // 命中条数总和
  latencyEmaMs: number   // 延迟 EMA（不随时间衰减）
  lastSampleAt: number
  lastHitAt: number
  lastRateLimitAt: number
}
```

评分（`score`）：

```text
denominator = max(samples, 5)          # 小样本平滑，避免 1 次命中就封顶
score = baseWeight
      + 2   * hit / denominator
      - 1.5 * empty / denominator
      - 2   * errors / denominator
      - 4   * rateLimited / denominator
      - 1   * reSearch / denominator
      - 0.5 * min(1, latencyEmaMs / 5000)
      + 0.75（若最近 burstMs=5s 内有过命中）
```

每请求选择算法：

```text
0. cls = classify(request.query)                       # §4.3.1 规则分类器
1. 指纹重搜检测：同指纹在 reSearchMs(120s) 内再次出现 → 给上次 provider 记 reSearch 负样本
2. filters = candidates − 冷却中的后端（429 后 cooldownMs=30s）
3. 若 filters 为空 → 全部候选，均匀随机（宁可用也报错）
4. 冷启动（该类别下任一候选的衰减后 samples < 3）→ filters 内均匀随机
5. exploration <= 0 → 取最高分；否则 softmax(score / exploration) 抽样（默认 0.15）
6. 执行后记录样本（结果 / 错误 / 限流）→ 节流写盘（§4.7）
```

- **探索率**：`exploration`（0~1）让非最优后端也有出镜机会，防止「热后端一坏全塌」。
- **防振荡**：分数基于衰减计数，单次失败不会立刻翻盘；只有 429 触发冷却，且冷却到期自动恢复。

#### 4.3.1 查询分桶（类别分类器）

分类器是**纯规则实现**（离线、零 token、可单测），键就是类别名：

| 类别 | 特征信号（关键词/模式，任一命中即可） |
|---|---|
| `academic` 学术 | `arxiv`、`paper`、`论文`、`研究`、`doi`、`10.`+数字、`期刊`、`sci`、`知网`、`scholar.google`、`citation` 等 |
| `news` 新闻时效 | `今天`、`最新`、`刚刚`、`news`、`breaking`、`股市`、`汇率`、`天气`、`发布会`、年份+「月/日」模式 |
| `tech` 技术工具 | 语言/框架/命令关键词：`python`、`docker`、`api`、`error`、`报错`、`教程`、`how to`、`配置`、`git` |
| `general` 通用 | 其余 |

- 未命中任何信号 → `general`；同 query 多信号 → 取最先命中的类别（表序即优先级）。
- 类别集合通过 `classes` 常量固定（不配置），保证持久化键稳定；后续扩类别是代码级变更。
- 类别只影响路由，不下发到 provider 或模型。

#### 4.3.2 无效检索反馈（重搜惩罚）

「学术类 DeepSeek 工具调用次数最少」这类观察在本层有两种落法：

1. **直接信号**（已覆盖）：空结果、低命中、错误、限流样本直接降权——无效检索的第一现场。
2. **重搜惩罚**（本小节新增）：policy 在内存中记录最近 N 次查询的
   `(归一化 query 指纹, provider, ts, cls)`。当短时间内（默认 2 分钟）出现**同一指纹的
   再次检索**（agent 觉得上次结果不够用 → 再次 web_search），说明上一个 provider 的本次
   回答无效：给该 provider + 该类别记一条 `reSearch` 负样本（罚级同空结果）。
   指纹 = 去停用词、小写、按词排序后的前 8 个 token 哈希，宽容措辞变化。

这样「无效检索次数更低 → 该类别下优先」不需要读 session —— 相邻搜索本身就是最强信号。
v1 不做跨会话、跨进程的重搜关联（指纹记忆只在单进程内，重启清空，避免冷数据误伤）。

### 4.4 seam 的最小扩展

`packages/web/web/src/index.ts` 新增一个**按 id 直连**的方法（不经过配置选择）：

```ts
export class WebRuntime extends Service {
  // 现有 register/search/fetch/providers 不变
  /** 按 id 调用指定 search provider，供路由/策略层使用。 */
  async searchWith(providerId: string, request: WebSearchRequest): Promise<WebSearchResult> {
    const provider = this.searchProviders.get(providerId)
    if (provider === undefined) {
      throw new WebError(
        'WEB_PROVIDER_CONFIGURED_MISSING',
        `web search provider "${providerId}" is not registered`,
      )
    }
    return provider.search(request)
  }

  async search(request: WebSearchRequest): Promise<WebSearchResult> {
    if (this.config.searchProvider === 'policy') {
      const policy = this.ctx.searchPolicy
      if (policy === undefined) {
        throw new WebError('WEB_PROVIDER_CONFIGURED_MISSING', 'searchProvider "policy" is configured but no search policy is mounted')
      }
      return policy.search(request)
    }
    // 现有静态选择逻辑不变
  }
}
```

不新增第二个错误类；沿用 `WebError`（code 不变）。`fetch` 侧采用同构设计，见
[web-fetch 多后端融合与动态路由](web-fetch-backends-policy.md)。

实现注意：`searchPolicy` 是**可选服务**，不能用 `this.ctx.searchPolicy` 属性读取——
scoped fiber（如 tool 执行上下文）没有 inject 它时，cordis 会抛
`cannot get property "searchPolicy" without inject`。必须走 `ctx.reflect.get('searchPolicy')`
（返回 undefined 表示未挂载），fetch 侧同理使用 `ctx.reflect.get('fetchPolicy')`。

### 4.5 新增包：`@coridis/web-search-policy`

```text
packages/web/web-search-policy/
├── package.json          # inject=['web']；peer/dev: cordis + @coridis/web
├── tsconfig.json         # references ./../web
├── README.md
├── src/
│   ├── index.ts          # name='web-search-policy', Config, apply → ctx.searchPolicy
│   ├── engine.ts         # 评分、衰减、选择、冷却、重搜指纹（纯逻辑，注入时钟与随机源）
│   ├── classifier.ts     # §4.3.1 查询类别规则分类器
│   └── store.ts          # §4.7 热数据文件的 load/save（原子写、损坏兜底）
└── tests/
    ├── engine.spec.ts    # 冷启动/质量择优/空结果/冷却/分桶隔离/重搜/衰减/探索
    ├── classifier.spec.ts# 类别判定表驱动用例
    ├── store.spec.ts     # 持久化往返、损坏版本兜底、路径解析
    └── policy.spec.ts    # 插件集成：路由、choice 事件、dispose 落盘
```

```ts
export interface Config {
  /** 参与路由的候选 provider id 子集；默认除 policy 外全部已注册 id。 */
  readonly candidates?: readonly string[]
  /** 探索温度；0 = 只选当前最优；默认 0.15。 */
  readonly exploration?: number
  /** 衰减半衰期（ms）；默认 300000。 */
  readonly halfLifeMs?: number
  /** 429 后冷却时长（ms）；默认 30000。 */
  readonly cooldownMs?: number
  /** 短时命中加成窗口（ms）；默认 5000。 */
  readonly burstMs?: number
  /** 重搜判定窗口（ms）；默认 120000。 */
  readonly reSearchMs?: number
  /** 初始权重（按 id 覆盖）；默认均等。 */
  readonly weights?: Readonly<Record<string, number>>
  /** 是否持久化热数据；默认 true。 */
  readonly persist?: boolean
  /** 热数据文件路径；默认 `${CORIDIS_DATA_DIR}/search-policy.json`，CORIDIS_DATA_DIR 未设时回退 `<cwd>/.coridis-home/search-policy.json`。 */
  readonly storePath?: string
}
```

挂载时校验 `candidates` 都能在 `web.providers().search` 里找到（迟挂载则每次请求时重检 +
超集裁剪），并把选择决策以 `web/policy-choice` 事件发出（非 Session 事件，不进模型上下文；
`ctx.searchPolicy.snapshot()` 供 TUI/诊断读取各后端当前分值、样本数、冷却状态）。

`policy.search()` 透传 `WebSearchRequest`（含 `signal`），对结果与抛出的 `WebError` 分别记
样本；错误**原样向上抛**（路由只影响选择，不吞错、不 fallback——保持「显式失败」原则）。

加载顺序：`apply` 启动时先读 store 文件折成全量初始样本（带时间戳），再做 candidates
校验；provide `ctx.searchPolicy` 后才允许 `searchProvider: 'policy'` 委托命中。

### 4.6 与 provider、tool、session 的边界

- provider 不知道 policy 存在；它们仍只 import `@coridis/web`。
- `tool-web` 照旧只调 `ctx.web.search`；错误仍是统一 `WebError`。
- 选择决策不进 Session：它不可被模型看到，因此不受「模型可见必须落日志」约束；
  `web/policy-choice` 是运行时诊断事件，未来 TUI 可展示「本次走了哪个后端」。

### 4.7 热数据持久化（memory 文件）

对应「在 .dsh 运行目录记录、下次读取、持续更新」的需求。

- **位置**：默认 `${CORIDIS_DATA_DIR}/search-policy.json`；`CORIDIS_DATA_DIR` 由 `dsh`
  启动器导出为 `<launcher ROOT>/.dsh`（launcher 同级数据目录，随项目整体搬迁），未设置时
  回退 `<进程 cwd>/.coridis-home`。`storePath` 显式配置优先级最高。**不新增命令行参数**：
  `dsh` 只加一行 `export CORIDIS_DATA_DIR="$ROOT/.dsh"`，数据目录本身不侵入启动器文件。
- **目录布局**（为后续记忆类能力预留，当前只用 search-policy）：

```text
coridis/
├── dsh                        # 启动器：无状态、无自修改，git 干净
└── .dsh/                      # dsh 数据目录（.gitignore；随项目复制/备份即迁移）
    └── search-policy.json     # memory 文件
    # 未来可扩展：history.jsonl、sessions/、usage.json
```

- **可迁移性规则**：
  - 文件只含聚合数字与 epoch 时间戳，无绝对路径、无 query 原文、无 key，跨机器复制安全；
  - provider id 是稳定短名，读取时做候选校验：文件里的未知 id 保留但暂不参与评分，
    等它再次注册后自动续用；
  - `version` + `updatedAt` 随文保存，离线时长按半衰期续算，「搬走歇几天再开」权重自动老化；
  - 损坏/版本不符 → 改名留档 `.corrupt-<ts>` 后从零开始，不阻塞启动；
  - 迁移 = 复制项目目录（含 `.dsh/`）；不复制则等价于从未训练过的全新后端集合。
- **内容**：不是裸样本数组，而是**分桶聚合**，控制文件体积：

```json
{
  "version": 1,
  "updatedAt": 1750000000000,
  "classes": {
    "academic": {
      "deepseek": { "samples": 34, "hit": 30, "empty": 2, "errors": 1, "rateLimited": 0, "reSearch": 1, "sourceSum": 148, "latencyEmaMs": 812, "lastSampleAt": 1750000000000, "lastHitAt": 1750000000000, "lastRateLimitAt": 0 },
      "tavily":   { "samples": 12, "hit": 8, "empty": 3, "errors": 1, "rateLimited": 0, "reSearch": 4, "sourceSum": 41, "latencyEmaMs": 1410, "lastSampleAt": 1750000000000, "lastHitAt": 1749999990000, "lastRateLimitAt": 0 },
      "serper":   { "samples": 9, "hit": 9, "empty": 0, "errors": 0, "rateLimited": 0, "reSearch": 0, "sourceSum": 63, "latencyEmaMs": 640, "lastSampleAt": 1750000000000, "lastHitAt": 1750000000000, "lastRateLimitAt": 0 }
    },
    "general": { }
  }
}
```

- **启动续算**：读出聚合后用 `(now - updatedAt)` 按半衰期整体衰减一次，等价于「休息期间
  同样老化」；`latencyEmaMs` 是 EMA，不参与时间衰减（只随新样本更新）。
- **写入**：内存样本/聚合变化后**节流 + 去抖**（默认 5s，进程退出时 flush）；写入采用
  `写临时文件 → rename` 原子替换；单文件大小上限（默认 64KB，超出裁最旧类别的聚合）。
- **容错**：文件缺失 → 全新开始；JSON 损坏/版本不符 → 改名留档（`*.corrupt-<ts>`）后
  全新开始，启动不失败。
- **隐私与安全**：文件只存数字聚合与时间戳，**不存 query 原文或搜索结果**；不含任何 key。
- **测试**：`persist: false` 时全程内存（现有单测默认关持久化）；store.spec 覆盖
  往返、衰减续算、损坏兜底、节流写。

## 5. 组装与配置

`presets/standard.yml`（已落盘；此处省略 multi 与 fetch provider 行）：

```yaml
plugins:
  - id: web-search-deepseek
    name: '@coridis/web-search-deepseek'
    config: { apiKeyEnv: DEEPSEEK_API_KEY, timeoutMs: 30000, maxRetries: 1 }

  - id: web-search-tavily
    name: '@coridis/web-search-tavily'
    config: { apiKeyEnv: TAVILY_API_KEY }

  - id: web-search-serper
    name: '@coridis/web-search-serper'
    config: { apiKeyEnv: SERPER_API_KEY, timeoutMs: 30000, maxRetries: 1 }

  - id: web-search-policy
    name: '@coridis/web-search-policy'
    config:
      candidates: [deepseek, tavily, serper]
      exploration: 0.15
      persist: true # 默认值；memory 落盘 $CORIDIS_DATA_DIR/search-policy.json（dsh 导出为 .dsh/）

  - id: tool-web
    name: '@coridis/tool-web'
    config: { search: true, fetch: true }

updates:
  - id: web
    config:
      searchProvider: policy   # policy | multi | deepseek | tavily | serper
      fetchProvider: deepseek  # deepseek | http
```

环境变量（`.env.example` 增加 `SERPER_API_KEY`；key 绝不入库）。

静态回退：把 `searchProvider` 改回任意后端 id，policy 仍可挂载但不再被咨询。
冷回退：policy 未挂载且配置 `policy` → 启动后可搜索但首次搜索报
`WEB_PROVIDER_CONFIGURED_MISSING`（与静态缺 id 行为一致）。v1 不做「policy 缺席时自动
退回静态 id」的隐式魔法。

`src/plugins/web-search` / `src/plugins/web-fetch` 继续作为手动宿主镜像（只包装 package，
不含逻辑）；serper 与 policy 经 preset 挂载，shipped apps 不读取 `src/plugins`。

## 6. 配置注册清单

| 文件 | 改动 |
|---|---|
| `packages/web/web/src/index.ts` | `searchWith(providerId, request)` + `searchProvider: 'policy'` 委托 |
| `packages/web/web-serp*` 新包 | `package.json`、`tsconfig.json`、`src`、`tests` |
| `packages/web/web-search-policy` 新包 | 同上 |
| `tsconfig.base.json` / `tsconfig.host.json` / `vitest.config.ts` | 新包 paths/references/aliases |
| `apps/cli`、`apps/tui` 的 `package.json` | 依赖 `@coridis/web-search-serper`、`@coridis/web-search-policy` |
| `presets/standard.yml`、`presets/README.md` | serper + policy 行、`searchProvider: policy` 说明、`.coridis-home/` 热数据位置说明 |
| `.env.example` | `SERPER_API_KEY` |
| `.gitignore` | 新增 `.dsh/`（启动器数据目录）；`.coridis-home/` 已忽略保持不变 |
| `dsh` 启动器 | 仅加 `export CORIDIS_DATA_DIR="$ROOT/.dsh"`，不新增任何命令行接口 |
| 文档 | README（包表、图）、capability-seams（Web seam 行加 policy 角色说明）、module-graph、web-search-design 实现记录 |

## 7. 测试策略（全部离线）

1. Serper provider：
   - 请求体 `{q, num}`、`X-API-KEY` 头、key 不落 body；
   - `organic[].title/link/snippet` 映射与坏条目过滤；
   - 401/403 → `WEB_UNAUTHORIZED`、429 重试后成功/耗尽、5xx 重试、超时/取消。
2. Seam 扩展：
   - `searchWith('x')` 直连指定 provider；未知 id 报 `WEB_PROVIDER_CONFIGURED_MISSING`；
   - `searchProvider: 'policy'` 但无 policy 服务 → 明确报错。
3. Policy（注入时钟与伪随机）：
   - 冷启动均匀；命中后端概率随高质量样本上升；
   - 短时命中加成生效；空结果半罚；`WEB_UPSTREAM_ERROR` 罚；429 → 冷却期内不再选中；
   - 重搜惩罚：同一指纹短窗口重搜 → 上一 provider 该类别记负样本；
   - 分桶隔离：学术类别的高分不影响新闻/通用类别的权重；
   - 窗口外样本衰减失效；单次失败不翻盘（防振荡断言概率区间或选序）；
   - `exploration: 0` → 恒选当前最高分。
4. 分类器：`classifier.spec.ts` 用表驱动覆盖学术/新闻/技术/通用与优先级顺序。
5. 持久化 store：
   - 聚合数据写入 → 读取折回一致；模拟 10 个半衰期后权重趋近基线；
   - 损坏 JSON / 版本不符 → `.corrupt-<ts>` 留档并从零开始，启动不失败；
   - 节流：高频样本只落盘一次（注入时钟）；`persist: false` 不写盘。
6. Preset：
   - `standard.yml` 挂载三 provider + policy 且 `searchProvider: policy`；
   - boot 后 `ctx.web.providers().search` 含 `policy` 除外的全部登记 id；
   - 借助 fake providers boot 一次，断言 `web_search` 工具走 policy 并产生 choice 事件；
   - 二次 boot（同 storePath）断言冷启动权重来自上次落盘数据。

## 8. 实施顺序

1. `web` 的 `searchWith` + policy 委托（含 seam 测试）；
2. `@coridis/web-search-serper`（wire/provider/tests）；
3. `@coridis/web-search-policy`
   3a. 分类器 + 评分/选择/冷却 + 重搜惩罚（纯逻辑测试）；
   3b. store 持久化（聚合、衰减续算、原子写、损坏兜底）；
4. 组装：preset、apps 依赖、tsconfig/vitest、`.env.example`、`.gitignore` 增 `.dsh/`、
   `dsh` 启动器加 `export CORIDIS_DATA_DIR="$ROOT/.dsh"`（无新命令行接口）；
5. 文档同步 + `npm run typecheck` / `npm test` / `npm run build` + boot 冒烟（含二次 boot 读回热数据）。

## 9. 验收标准

- `web_search` 可在 DeepSeek / Tavily / Serper 三后端间由 policy 自动调度；
- 静态 `searchProvider` 任一后端仍可用，语义与现在一致；
- 高质量命中提升后端选择概率，空结果/错误/429 按 §4.3 降权或冷却；
- 查询按 §4.3.1 分桶，同一后端在不同类别持有独立权重；重搜按 §4.3.2 产生负反馈；
- 热数据按 §4.7 落盘 `${CORIDIS_DATA_DIR}/search-policy.json`（经 dsh 为 `.dsh/`），重启读回、
  离线衰减续算；整个项目目录复制即可迁移 memory；
- `tool-web`、agent-loop、session 零改动；
- provider 包之间零 import；policy 只依赖 `@coridis/web`；
- 全部测试离线；构建通过；`SERPER_API_KEY` 与任何 query 原文不出现在提交内容里。
## 10. 实现记录

2026-11-30 完成 §8 的全部步骤：

| 层 | 实现 |
|---|---|
| Seam | `packages/web/web/src/index.ts`：`searchWith(providerId, request)`；`searchProvider: 'policy'` 委托 `ctx.searchPolicy`（未挂载时 `WEB_PROVIDER_CONFIGURED_MISSING`）；新增中性 `WebSearchPolicy` 接口 |
| Provider | `packages/web/web-search-serper`：`/search`、`X-API-KEY`、`organic[]` 映射、统一 `WebError` |
| 扇出 | `packages/web/web-search-multi`：并发调用、URL 去重、部分失败容忍（`searchProvider: multi`） |
| 路由层 | `packages/web/web-search-policy`：`engine.ts`（衰减统计、评分、冷却、重搜指纹、softmax）、`classifier.ts`（academic/news/tech/general）、`store.ts`（memory 文件）、`index.ts`（`ctx.searchPolicy`、`web/policy-choice` 事件、5s 节流落盘） |
| Memory | `${CORIDIS_DATA_DIR}/search-policy.json`；`dsh` 导出 `CORIDIS_DATA_DIR=$ROOT/.dsh`，未经 dsh 启动回退 `<cwd>/.coridis-home`；`.gitignore` 忽略 `.dsh/` |
| 组装 | `presets/standard.yml`：三 provider + multi + policy，`searchProvider: policy`；apps 依赖、tsconfig/vitest 已同步 |

与设计稿的偏差（均为实现细化）：

- **滑动窗口 → 指数衰减累计计数**：持久化需要聚合值；`windowSize` 配置项取消，改为
  `halfLifeMs` 衰减；冷启动判定与评分都基于衰减后的计数。
- **评分使用 `max(samples, 5)` 平滑**：避免单次命中把分数顶满，同时保留「样本越多越可信」。
- **重搜指纹记忆只存在单进程内**（不写盘），避免跨重启的冷数据误伤。

测试覆盖（全部离线）：

- `web/tests/web.spec.ts`：`searchWith` 直连、`policy` 委托与缺失报错；
- `web-search-serper/tests/*`、`web-search-multi/tests/*`：映射、重试、扇出、去重；
- `web-search-policy/tests/classifier.spec.ts`：四类判定与优先级、ASCII 词边界；
- `web-search-policy/tests/engine.spec.ts`：冷启动均匀、质量择优、空结果半罚、429 冷却与恢复、
  分桶隔离、重搜惩罚、时间衰减、softmax 探索、无候选报错；
- `web-search-policy/tests/store.spec.ts`：往返、缺失、损坏/版本备份、坏记录过滤、路径解析；
- `web-search-policy/tests/policy.spec.ts`：插件路由、`web/policy-choice`、dispose 落盘；
- `tests/presets.spec.ts`：standard 的 provider/policy 行与选择。

验证结果：`npm run typecheck`、`npm test`（45 文件 / 266 测试通过）、`npm run build` 通过。
boot 冒烟（`profiles/tui` + standard preset，`CORIDIS_DATA_DIR` 指向临时目录）：

```text
searchProvider: policy
search providers: [ deepseek, tavily, serper, multi ]
policy mounted: true
choice: {"cls":"academic","providerId":"tavily","scores":{"deepseek":0,"tavily":0,"serper":0}}
snapshot: {"academic":{"tavily":{"score":-0.4,"samples":1,"cooling":false}}}
memory file written: {"tavily":{"samples":1,"errors":1,...}}
```

冷启动按类别均匀抽取（示例抽到 tavily）；失败被记录为负样本；dispose 时 memory 落盘。
