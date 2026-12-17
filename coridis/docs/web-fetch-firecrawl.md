# Firecrawl 接入设计（web-fetch）

> 状态：设计 + 实现记录（2026-12-07）。把 Firecrawl 作为 `ctx.web` 的又一个
> **fetch provider**，用于抓取需要 JS 渲染/代理的页面（例如抖音、哔哩哔哩的公开页）。
>
> 依据：[Firecrawl 文档](https://docs.firecrawl.dev/introduction)、
> [Scrape API](https://docs.firecrawl.dev/api-reference/endpoint/scrape)（2026-12-07 读取）、
> [`web-fetch 多后端设计`](web-fetch-backends-policy.md)。

## 0. 结论

- Firecrawl 是 **fetch（抓单页）** 能力，不是 search；因此只实现
  `@coridis/web-fetch-firecrawl`，注册到 `ctx.web` 的 fetch registry。
- `web_fetch` 工具、session、agent-loop 均不需要改；TUI 也不需要改。
- 挂载由 `presets/standard.yml` 管理（不是 base bundle），符合“插件只由 preset 注册”的规则。
- 默认**不**进入 `web-fetch-policy` 的普通候选、也不进入 `web-fetch-multi` 的后端，避免普通
  抓取消耗 Firecrawl credits。
- **两层自动路由**：
  1. 已知反爬站点（`bilibili.com` / `b23.tv` / `douyin.com` / `iesdouyin.com`，含子域名）
     由 `preferred` 规则直接走 firecrawl；
  2. **全网兜底**：其它任意页面在普通后端全部失败，或只拿到反爬壳页（正文过短、包含
     captcha / enable JavaScript / Cloudflare 等标记）时，自动升级到 firecrawl 再试一次。
     正常页面不会触发，因此不会产生额外费用。

## 1. 适用场景与限制

适合：

- 需要 JS 渲染、懒加载、简单反爬处理的公开页面；
- 需要 Firecrawl 的代理/缓存能力，或希望直接得到 Markdown 正文。

不适合/不承诺：

- 登录后内容、私密内容、需要绕过访问控制或验证码的页面；
- DRM 视频流、付费内容；
- 抖音/哔哩哔哩的反爬策略经常变化，Firecrawl 也可能失败；失败会以明确的 `WebError` 返回，
  不做重试以外的绕过。
- 合规：抓取前确认目标站点 robots.txt/ToS 允许；不要用本接入规避平台限制。

## 2. Firecrawl API 事实

| 项 | 值 |
|---|---|
| 端点 | `POST https://api.firecrawl.dev/v2/scrape` |
| 鉴权 | `Authorization: Bearer <FIRECRAWL_API_KEY>` |
| 请求体 | `{ url, formats: ["markdown"], onlyMainContent: true, removeBase64Images: true }` |
| 成功响应 | `{ success: true, data: { markdown, metadata: { title?, sourceURL?, ... } } }` |
| 失败响应 | HTTP 4xx/5xx，body 形如 `{ success: false, error, code }` |
| 计费 | 按 scrape 次数/额度计费（以 Firecrawl 账单为准） |

`title` 可能是 string 或 string[]（取第一个非空值）；正文以 Markdown 返回。

## 3. 映射

### 3.1 请求

| 中性字段 | Firecrawl | 规则 |
|---|---|---|
| `url` | `url` | 原样传递；provider 侧要求非空、http(s)、有 host，否则 `WEB_INVALID_REQUEST` |
| — | `formats` | 固定 `["markdown"]`，只取正文 |
| — | `onlyMainContent` | 固定 `true` |
| — | `removeBase64Images` | 固定 `true`，避免超长 base64 |
| `signal` | fetch signal | 与超时合并 |

### 3.2 响应

| Firecrawl | `WebFetchResult` | 规则 |
|---|---|---|
| `data.markdown` | `text` | 必须是非空字符串，否则 `WEB_UPSTREAM_ERROR` |
| `data.metadata.title` | `title` | string 或 string[] 的第一个非空值；缺失则省略 |
| `data.metadata.sourceURL` | `url` | 非空时优先，否则用请求 URL |
| 其它 metadata | — | 忽略 |

### 3.3 错误 → `WebError`

| HTTP/情况 | code | 重试 |
|---|---|---|
| 400、413 | `WEB_INVALID_REQUEST` | 否 |
| 401、403 | `WEB_UNAUTHORIZED` | 否 |
| 402 | `WEB_QUOTA_EXCEEDED` | 否 |
| 429 | `WEB_RATE_LIMITED` | 是 |
| 408、5xx | `WEB_UPSTREAM_ERROR` | 是 |
| 网络错误 | `WEB_UPSTREAM_ERROR` | 是 |
| 超时/取消 | `WEB_TIMEOUT` | 否 |
| 非 JSON / `success:false` / 缺正文 | `WEB_UPSTREAM_ERROR` | 否 |
| 缺 API key | `WEB_UNAUTHORIZED` | 否 |

重试策略与其它 fetch provider 一致：`maxRetries` 默认 1，固定 500ms 退避，
`Retry-After` 上限 2s，等待期间响应调用方取消。

## 4. 包结构

```text
packages/web/web-fetch-firecrawl/
├── package.json
├── tsconfig.json
├── README.md
├── src/
│   ├── index.ts     # name='web-fetch-firecrawl', inject=['web'], Config, apply
│   ├── provider.ts  # HTTP、超时、重试、错误映射
│   └── wire.ts      # 纯请求/响应映射
└── tests/
    ├── wire.spec.ts
    └── provider.spec.ts
```

Config：

| 字段 | 默认 | 说明 |
|---|---|---|
| `id` | `'firecrawl'` | provider id |
| `apiKeyEnv` | `'FIRECRAWL_API_KEY'` | 每次请求读取 |
| `baseURL` | `'https://api.firecrawl.dev'` | API base |
| `timeoutMs` | `60000` | 单页可能较慢 |
| `maxRetries` | `1` | 408/429/5xx/网络错误 |

## 5. 组装与使用

`presets/standard.yml` 增加一行（不进入 multi / policy 默认候选）：

```yaml
  - id: web-fetch-firecrawl
    name: '@coridis/web-fetch-firecrawl'
    config:
      apiKeyEnv: FIRECRAWL_API_KEY
      timeoutMs: 60000
      maxRetries: 1
```

使用方式（Key 写在 `~/agent-software/.coridis.env`）：

```sh
export FIRECRAWL_API_KEY=fc-...
```

默认 `standard` preset 已经包含自动规则，无需改 `fetchProvider`：

```yaml
  - id: web-fetch-policy
    config:
      candidates: [deepseek, tavily, http]
      escalateTo: firecrawl        # 全网兜底：失败/壳页时升级
      preferred:
        - host: bilibili.com
          provider: firecrawl
        - host: b23.tv
          provider: firecrawl
        - host: douyin.com
          provider: firecrawl
        - host: iesdouyin.com
          provider: firecrawl
```

- 命中 `preferred`：直接选 firecrawl（按 host 后缀匹配，`www.`/`m.`/`v.` 子域名都命中）；
- 普通页面：先走原动态路由；失败或返回反爬壳页时，升级到 firecrawl；
- 健康页面（正文 ≥ `escalateMinChars`，默认 80 字符且无挑战页标记）不会触发升级；
- firecrawl 失败时，失败页保留原来的错误；壳页则返回原来的短结果，避免“什么都没有”；
- 想增加“直接走 firecrawl”的站点，在 `preferred` 里加 `{ host, provider: firecrawl }`；
  其余站点不需要列举。

TUI 中直接让模型 `web_fetch` 目标页面即可；工具、session、agent-loop 均无改动。

## 6. 测试

全部离线，mock `fetch`：

- 请求映射：端点、Bearer 头、body 固定字段、URL 校验；
- 响应映射：markdown/title（string 与数组）/sourceURL 回退、`success:false`、缺正文；
- 错误：401/402/429（重试成功与耗尽）/5xx/超时/取消/缺 key/非 JSON。

## 7. 验收标准

- `web_fetch` 在 `fetchProvider: firecrawl` 时走 Firecrawl，返回 Markdown 正文与标题；
- 缺少 `FIRECRAWL_API_KEY` 时不发请求并报 `WEB_UNAUTHORIZED`；
- 429/5xx 按统一策略重试，错误 code 可区分；
- 普通健康页面不消耗 Firecrawl credits；命中 `preferred` 或触发升级的页面才走 firecrawl；
- apps 不 import、不声明该插件；只由 preset 挂载；
- 全部测试离线，`npm run typecheck` / `npm test` / `npm run build` 通过。

## 8. 非目标

- 不接入 `/v2/crawl`（整站爬取）、`/v2/map`、`/v2/search`、`interact`；
- 不做抖音/哔哩哔哩的登录、签名、验证码或反爬绕过；
- 不把抓取正文塞进 `web_search` 结果。

## 9. 实现记录

2026-12-07 落地 `@coridis/web-fetch-firecrawl`（wire/provider/tests），
`presets/standard.yml` 增加挂载行；默认 `fetchProvider` 仍是 `policy`，
需要时改成 `firecrawl` 或把其加入 policy 候选。
