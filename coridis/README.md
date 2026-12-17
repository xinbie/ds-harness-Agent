# coridis

一个由 [Cordis](https://github.com/cordiverse/cordis) 插件组装而成的最小 agent harness。
底层使用 DeepSeek Harness 的 vendored fork `@deepseek-ai/cordis` 4.0.6-alpha.1，而不是上游
`cordis` 包。包分层、能力接缝（capability seams）、profile/bundle 组合方式和事件词汇均参考
[DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)（“一切皆插件”）。

> **状态：最小可用 agent。** 实现阶段已完成：profile 可以组合并启动，agent preset 决定挂载
> 哪些可选工具，agent-loop 驱动轮次与工具调用；`headless` profile 可用
> `coridis "<task>"` 端到端运行 DeepSeek 模型、DeepSeek Search 与本地文件系统；`tui` profile
> 额外提供交互式终端界面（`coridis-tui`）。

## 范围

coridis 是建立在本仓库这些接缝之上的最小可用 agent：

- 一个模型 Provider：DeepSeek（OpenAI 兼容 chat completions）
- `standard` preset 提供六个模型侧工具：`web_search`、`web_fetch`、`read`、`ocr`、`read_image`、`download_image`
- 两个 profile：`headless`（一次性 CLI）与 `tui`（交互式终端）
- 三个 preset：`standard`（可选 DeepSeek/Tavily/Serper 搜索、DeepSeek/Tavily/http 抓取）、
  `minimal`（无 web 工具）、`tavily`（仅 Tavily）
- 两个命令：`coridis "<task>"` 与 `coridis-tui`

## 架构

运行中的 coridis 是一棵 Cordis 插件树，不存在特权核心。插件向共享 Context 贡献服务
（`ctx.llm`、`ctx.tools`、`ctx.fs`、`ctx.web`、`ctx.agents` 等）、类型化事件和可逆 effect。
**profile** 是一个有序的 **bundle** 列表；bundle 是插入插件行的 `cordis.patch.yml` 层。
**preset** 是 `presets/<id>.yml`，在 bundle 之后、用户 patch 之前应用的一组可选插件行。
每一行都可以被后续层或用户自己的 patch 替换。

**插件注册表只有 preset**：`apps/cli` 与 `apps/tui` 不 import、也不在 `package.json` 里声明
任何可选插件（web-search/*、web-fetch/*、tool-web 等）。它们只负责启动 profile，插件行由
`presets/standard.yml` 按包名解析。新增插件只需要“新增 workspace 包 + 在 preset 里加一行”，
不需要改 app 代码或 app 依赖；外部 npm 插件装在仓库根即可被解析。

模型侧能力是**接缝（seam）**：Service Definition 拥有接口和 `ctx.<key>`，一个或多个
Service Provider 实现它，Consumer（通常是工具）使用它。替换 Provider 即可更换整个产品能力，
无需改 agent-loop。

```text
apps/cli ──> app-boot ──> profile: base ──> headless
                    │         │
                    │         ├─ session      (ctx.sessions)
                    │         ├─ llm          (ctx.llm) ── llm-deepseek
                    │         ├─ system-prompt(ctx.systemPrompt)
                    │         ├─ tools        (ctx.tools)
                    │         │    └─ tool-fs ── fs (ctx.fs) ── fs-local
                    │         ├─ web          (ctx.web) ── web-fetch-http
                    │         ├─ agent        (ctx.agents)
                    │         └─ agent-loop   (driver)
                    │
                    └─ preset: standard
                         ├─ web-search-deepseek ── web
                         ├─ web-search-tavily  ── web
                         ├─ web-search-serper  ── web
                         ├─ web-search-multi   ── web（三后端并发扇出）
                         ├─ web-search-policy  ── web（按查询类别选择单一后端）
                         ├─ web-fetch-deepseek ── web
                         ├─ web-fetch-tavily  ── web
                         ├─ web-fetch-multi   ── web（并行提取，取最优结果）
                         ├─ web-fetch-policy  ── web（按 URL 类别选择单一提取器）
                         ├─ tool-web           ── web / tools
                         ├─ tool-ocr           ── tools（本地 OCR）
                         ├─ tool-vision        ── tools（read_image / download_image）
                         ├─ update web.searchProvider = policy | multi | deepseek | tavily | serper
                         └─ update web.fetchProvider  = policy | multi | deepseek | http | tavily

apps/tui ──> app-boot ──> profile: base ──> tui (ctx.tuiRun) ──> terminal loop
```

修改 `packages/` 前请先读 [docs/architecture.md](docs/architecture.md)。

## 仓库结构

```text
coridis/
├── apps/cli/                     # @coridis/cli — `coridis` 可执行文件
├── apps/tui/                     # @coridis/tui-app — `coridis-tui` 可执行文件
├── apps/bench/                   # @coridis/bench — harness-bench 跑分适配（hb-agent）
├── packages/
│   ├── core/                     # 循环、会话、提示词、工具、agent、scope
│   │   ├── scope/                # @coridis/scope
│   │   ├── session/              # @coridis/session
│   │   ├── system-prompt/        # @coridis/system-prompt
│   │   ├── tools/                # @coridis/tools
│   │   ├── agent/                # @coridis/agent
│   │   └── agent-loop/           # @coridis/agent-loop
│   ├── llm/                      # @coridis/llm, @coridis/llm-deepseek
│   ├── fs/                       # @coridis/fs, @coridis/fs-local, @coridis/tool-fs
│   ├── web/                      # @coridis/web、各 Provider、tool-web、tool-ocr、tool-vision
│   ├── boot/app-boot/            # @coridis/app-boot
│   ├── tui/                      # @coridis/tui-theme, -render, -components
│   └── bundle/                   # @coridis/base, @coridis/headless, @coridis/tui
├── profiles/headless/profile.yml # 已发布 profile 的 bundle 顺序
├── profiles/tui/profile.yml      # 交互式终端 profile
├── presets/                      # 每个 agent 的可选工具组合
├── docs/                         # 架构、接缝、生命周期、cookbook、tui-style
├── tsconfig.base.json            # 编译选项 + workspace 路径
├── tsconfig.host.json            # 引用全部 package 的聚合工程
├── tsdown.config.ts              # workspace 打包构建
└── vitest.config.ts
```

## 包一览

| 包 | 角色 | 拥有 / 注入 |
|---|---|---|
| `@coridis/scope` | 库 | scope key、按 scope 分发 |
| `@coridis/session` | Service Definition | `ctx.sessions` |
| `@coridis/system-prompt` | Service Definition | `ctx.systemPrompt` |
| `@coridis/tools` | Service Definition | `ctx.tools` |
| `@coridis/agent` | Service Definition | `ctx.agents` |
| `@coridis/agent-loop` | driver / AgentFactory | 注入核心服务 |
| `@coridis/llm` | Service Definition | `ctx.llm` |
| `@coridis/llm-deepseek` | Service Provider | 注册到 `ctx.llm`（OpenAI 兼容） |
| `@coridis/llm-openai` | Service Provider | 注册到 `ctx.llm`（OpenAI Chat Completions） |
| `@coridis/llm-anthropic` | Service Provider | 注册到 `ctx.llm`（Anthropic Messages） |
| `@coridis/llm-gemini` | Service Provider | 注册到 `ctx.llm`（Gemini generateContent） |
| `@coridis/fs` | Service Definition | `ctx.fs` |
| `@coridis/fs-local` | Service Provider | 注册到 `ctx.fs` |
| `@coridis/tool-fs` | Consumer | 在 `ctx.tools` 注册 `read` |
| `@coridis/web` | Service Definition | `ctx.web` |
| `@coridis/web-search-deepseek` | Service Provider | 注册到 `ctx.web`（preset 默认） |
| `@coridis/web-search-tavily` | Service Provider | 注册到 `ctx.web` |
| `@coridis/web-search-serper` | Service Provider | 注册到 `ctx.web` |
| `@coridis/web-search-multi` | Service Provider（扇出） | 通过 `ctx.web.searchWith` 合并多个后端 |
| `@coridis/web-search-policy` | Service Provider（路由） | 按查询类别选择后端；记忆存于 `.dsh/` |
| `@coridis/web-fetch-http` | Service Provider | 注册到 `ctx.web`（base 常驻） |
| `@coridis/web-fetch-deepseek` | Service Provider | 注册到 `ctx.web`（preset 默认） |
| `@coridis/web-fetch-tavily` | Service Provider | 注册到 `ctx.web` |
| `@coridis/web-fetch-firecrawl` | Service Provider | 注册到 `ctx.web`（Firecrawl scrape） |
| `@coridis/web-fetch-multi` | Service Provider（扇出） | 并行提取，保留信息量最大的结果 |
| `@coridis/web-fetch-policy` | Service Provider（路由） | 按 URL 类别选择提取器；记忆存于 `.dsh/` |
| `@coridis/tool-web` | Consumer | 注册 `web_search`、`web_fetch` |
| `@coridis/tool-ocr` | Consumer | 注册 `ocr`（本地 Tesseract，无需 key） |
| `@coridis/tool-vision` | Consumer | 注册 `read_image` 和 `download_image`（下载不需要 key） |
| `@coridis/app-boot` | boot | profile/bundle/preset 组合 |
| `@coridis/base` | bundle | 第一层 patch |
| `@coridis/headless` | bundle + runner | 一次性任务模式 |
| `@coridis/cli` | app | `coridis` 可执行文件 |
| `@coridis/tui-theme` | 库 | 颜色 token、ANSI 编码 |
| `@coridis/tui-render` | 库 | cell buffer、布局、输入、帧差分 |
| `@coridis/tui-components` | 库 | banner、prompt、transcript、footer |
| `@coridis/tui` | bundle + runner | 交互模式、`ctx.tuiRun` |
| `@coridis/tui-app` | app | `coridis-tui` 可执行文件 |
| `@coridis/bench` | app | harness-bench Runner 适配，入口 `hb-agent`；见 [harness-bench.md](docs/harness-bench.md) |

## 设计规则

1. **一切皆插件。** 没有包拥有特权核心；行为通过挂载添加。
2. **注册即 effect。** 每个 `register`/`section`/`on` 都返回 disposer 或绑定到所属插件 fiber，
   卸载时干净回收。
3. **依赖服务，而非包。** 声明 `inject = ['tools', 'web']`；只 import 类型，不 import 具体
   Provider。
4. **模型可见即必须落日志。** 模型看到的任何输入都必须能从 Session 日志重建。
5. **接缝有三个角色。** 修改能力意味着同时设计 Definition、Provider 和 Consumer。
6. **一个包只做一件事。** Provider 包之间不互相 import；Consumer 不 import Provider。

## 开发

```sh
npm install
npm run typecheck
npm test
npm run build

export DEEPSEEK_API_KEY=...      # 模型 + 默认 DeepSeek Search
export TAVILY_API_KEY=...        # standard 选择 tavily 或 --preset tavily 时需要
export OPENAI_API_KEY=...        # 可选：llm-openai
export ANTHROPIC_API_KEY=...     # 可选：llm-anthropic
export GEMINI_API_KEY=...        # 可选：llm-gemini
npm run coridis -- "查找 Cordis 插件文档并总结生命周期"
```

需要 Node.js >= 20.19 与 npm >= 10（随 Node 一起提供）。本仓库是 npm workspace：内部依赖
写成 `"*"`，由 npm 解析到同级包。`npm run coridis` 运行编译后的 CLI，所以先 build 一次
（或使用 `npm run dev`，它会先构建再运行）。

常用命令：

```sh
npm run coridis -- --help                              # 用法与环境变量
npm run coridis -- --json "..."                        # 逐行输出 Session 事件
npm run coridis -- --preset minimal "..."              # 仅 read，无 web 工具
npm run coridis -- --preset tavily "..."               # 仅 Tavily preset
npm run coridis -- --patch ./local.patch.yml "..."     # 在 preset 之后追加 patch
npm run coridis -- --profile headless "..."            # 选择 profiles/ 下的 profile
./dsh                                                  # 本地工具链 + 构建 + TUI（standard preset）
./dsh --preset minimal                                 # 不带 web 工具的 TUI
```

**模型厂商**：`@coridis/base` 只挂载 DeepSeek adapter（`deepseek-chat`）；`standard` preset
额外挂载 OpenAI / Anthropic / Gemini 三个 adapter，分别注册 `gpt-4o`、
`claude-sonnet-5-5`、`gemini-2.5-pro`。用 `--model` 选择：

```sh
./dsh --model gpt-4o
./dsh --model claude-sonnet-5-5
./dsh --model gemini-2.5-pro
```

模型 id 必须在某个 adapter 的 `models` 列表里；要给同一厂商开放更多模型，在
[`presets/standard.yml`](presets/standard.yml) 对应行加 `models: [id1, id2]` 即可。
`minimal` / `tavily` preset 不挂载这三家 adapter，只用 DeepSeek 模型。
模型 key 同样放 `~/.coridis.env`（`OPENAI_API_KEY` / `ANTHROPIC_API_KEY` / `GEMINI_API_KEY`）。

`./dsh` 还会导出 `CORIDIS_DATA_DIR=<repo>/.dsh`，用于路由记忆
（`search-policy.json` 与 `fetch-policy.json`，已 gitignore；随项目目录复制即可保留统计）。

CLI 从 `DEEPSEEK_API_KEY` 读取模型与 DeepSeek web 后端的 key。`standard` 挂载三个搜索
Provider 及其扇出/路由层、三个抓取 Provider 及其扇出/路由层，然后通过
[`presets/standard.yml`](presets/standard.yml) 的 `updates.web.config.searchProvider` /
`fetchProvider` 为每种能力选择一个后端；改这两个值即可切换后端，无需改命令。
`--preset tavily` 是仅 Tavily 的替代方案，`--preset minimal` 不挂载任何 web 工具。
`read` 的相对路径以 CLI 运行目录为基准。`CORIDIS_PROFILE_DIR` 与 `CORIDIS_PRESET_DIR`
可覆盖对应目录。

## 测试

`npm test` 用 Vitest 直接跑 package 源码（无需先构建）。覆盖范围：scope 可见性、Session
派生、prompt 组装、工具管线、adapter 选择与 wire 映射、完整 agent 轮次/工具循环、文件系统
边界、web Provider 行为、profile 与 preset 组合、CLI 参数解析，以及一个最小的 LLM 请求 +
`web_search` Agent 轮次（`tests/cordis.spec.ts`）。

## 文档

- [产品需求（中文）](docs/product-requirements.md)
- [架构](docs/architecture.md)
- [Cordis 入门](docs/cordis-primer.md)
- [能力接缝](docs/capability-seams.md)
- [Agent 生命周期](docs/agent-lifecycle.md)
- [术语表](docs/glossary.md)
- [模块图](docs/module-graph.md)
- [开发指南](docs/development.md)
- [新增 package](docs/cookbook/adding-a-package.md)
- [新增工具](docs/cookbook/adding-a-tool.md)
- [高并发连续爬虫教程（中文）](docs/cookbook/continuous-crawler.md)
- [web-search 设计：DeepSeek Search 与多 Provider（中文）](docs/web-search-design.md)
- [web-search 多后端与动态优先级设计（中文）](docs/web-search-backends-policy.md)
- [web-fetch 多后端与动态路由设计（中文）](docs/web-fetch-backends-policy.md)
- [Firecrawl 接入设计（web-fetch，中文）](docs/web-fetch-firecrawl.md) —— standard preset 自动把
  B 站/抖音域名路由到 firecrawl，其余页面仍走原动态路由
- [Agent 工作指南](AGENTS.md)

## 许可证

MIT，见 [LICENSE](LICENSE)。
