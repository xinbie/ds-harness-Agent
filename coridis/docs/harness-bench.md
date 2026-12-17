# harness-bench 接入：`hb-agent`

> 状态：已实现（2026-12-10）。
> 目标：把 [harness-bench Runner](https://bench.ainami.tech:3071/#docs/agent) 接入 coridis，
> 用 `hb-agent` 作为“Headless Agent”跑分。
>
> 相关：[架构](architecture.md)、[能力接缝](capability-seams.md)、
> [development](development.md)。

## 0. 结论

Runner 每次在**独立临时工作目录**里启动一个可执行文件，固定传 6 个参数：

```text
<agent> --baseurl <模型地址> --key <临时凭据> prompt "<完整提示词>"
```

我们的接入是一个新 app `@coridis/bench` + 仓库根目录的可执行包装
`coridis/hb-agent`：

```sh
harness-bench run --data-id <bench@version> -- /root/agent-software/coridis/hb-agent
```

`hb-agent` 启动后：

1. 解析 6 个参数；
2. 在进程内挂载 coridis 的服务（llm/tools/session/agent-loop），把 Runner 给的
   `baseurl + key` 包装成一个 OpenAI-compatible `LlmAdapter`（平台指定模型，请求体
   **不携带** `model`，端点报缺 model 时用 `HB_BENCH_MODEL` 重试一次）；
3. 提供受限于任务工作目录的工具：`write_file`、`read_file`、`list_files`、
   `ocr`（tesseract/pdftotext）、`shell`（bash）；
4. 下载提示词中的附件到 `.hb-attachments/`，文本内容内联进模型提示，轨迹里
   只保留附件编号、去掉带签名的链接；
5. 把 session 事件映射成 Runner 要求的 JSONL 轨迹；
6. 扫描工作目录收集产物，输出一对 `<hb_result>…</hb_result>` 标记并以 0 退出。

**没有修改任何 `packages/core` 文件**；bench app 只是 seam 的消费者。

## 1. Runner 协议要点（来自官方 docs/agent）

- 固定参数顺序：`--baseurl <url>`、`--key <key>`、`prompt "<prompt>"`，共 6 个；
- 模型请求：`POST <baseurl>/chat/completions`，头 `Authorization: Bearer <key>`；
- 输出：stdout 里一对 `<hb_result>` / `</hb_result>` 包住**一个** JSON 对象
  （也可以纯 JSON 输出，但不能混日志）；标记外的日志被忽略；
- 结果字段（严格校验，区分大小写、不能有 null、多余字段）：
  - `answer`：字符串，≤ 1 MiB；
  - `outputs`：`[{ "path": 绝对或相对路径, "content": 非空简介 }]`，
    ≤ 100 个文件、合计 ≤ 12 MiB、相对路径用 `/`、不含 `..`；
  - `trace`：本机轨迹文件的绝对路径，扩展名 `.jsonl`，≤ 4 MiB，至少一行；
- 轨迹文件：绝对路径、扩展名 `.jsonl`，UTF-8，每行一个完整 JSON，**不能有空行
  或结尾换行**（Runner 按 `\n` 切行并逐行校验），≤ 4 MiB，至少一行；
- 轨迹行：
  - `seq` 从 0 连续，且 Runner 校验 **seq == 行下标**；`turn` 从 1 开始，系统提示用 0；
  - `time` 为 Unix 毫秒时间戳，可选 `end_time` 必须 `>= time`；
  - 角色 `system` / `user` / `context` / `assistant` / `tool`；前四者必须带
    `content`（允许空串），`tool` 行**不能**带 `content`；
  - `tool` 行必须带 `name`、对象 `arguments`（序列化后必须以 `{` 开头）、
    字符串 `result`；
- 产物：`path` 会被 `filepath.Base` 压成 basename 并在工作目录顶层读取，因此
  **只接受顶层普通文件**；名字不能以 `.` 开头、不能含 `\` 或 `:`、不能重复；
  单文件 ≤ 12 MiB、最多 100 个；
- stdout（含日志和标记）≤ 24 MiB 且必须整体是合法 UTF-8；**stderr 被 Runner 丢弃**；
- 附件在提示词中是 Markdown 语法：图片 `![附件 1](url)`，文件 `[附件 2](url)`；
  轨迹里只保留附件编号。

> 以上规则除官方 docs 外，还逐条对照了 `harness-bench` 二进制的校验代码
> （`protocol.ValidateTrace` / `runner/run.readAgentTrace` /
> `validateTraceRecord` / `collectFiles` 的反汇编），以二进制为准。

## 2. 首次跑分步骤

1. 打开 https://bench.ainami.tech:3071 ，用 GitHub 或 Gitee 登录，填写真实姓名与学号；
2. 个人主页 → Runner 认证 → 复制登录命令，在本机执行：

```sh
cd "/root/agent-software/coridis/harness bench"
./harness-bench login https://bench.ainami.tech:3071
```

3. 按提示粘贴网页上的“私有 User ID”（输入不回显）；
4. 查看可用数据版本后开跑：

```sh
# websearch-bench 每题 180s 超时；150s 软截止让 Agent 先提交部分答案，
# 避免被 Runner SIGKILL 记成 timeout
export HB_BENCH_DEADLINE_MS=150000

./harness-bench run --data-id <bench@version> -- /root/agent-software/coridis/hb-agent
```

5. 中断后继续：`./harness-bench run --resume <run_id>`；
   同一版本重跑沿用最近一轮记录，可加 `--rerun` 重新刷榜。

`harness bench/` 目录（含 Runner 二进制）已加入 `.gitignore`，不会提交到仓库。

## 3. 文件与结构

```text
apps/bench/
├── package.json
├── tsconfig.json
├── tsdown.config.ts
├── src/
│   ├── bin.ts         # CLI：解析 argv、跑题、输出 <hb_result>、退出码
│   ├── agent.ts       # 挂载 coridis 服务、驱动 agent-loop、收集产物与轨迹
│   ├── adapter.ts     # bench LlmAdapter（chat completions，model 省略 + fallback）
│   ├── tools.ts       # write_file / read_file / list_files / ocr / shell（cwd 受限）
│   ├── attachments.ts # 附件下载、文本内联、轨迹去签名链接
│   ├── args.ts        # 6 参数解析
│   └── trace.ts       # JSONL 轨迹（seq/turn/time/role，4 MiB 上限）
└── tests/             # 20 个离线测试
hb-agent                # 仓库根目录可执行包装（保持任务 cwd 不变）
docs/harness-bench.md   # 本文档
```

`hb-agent` 不 `cd`、不改环境，直接 `exec node apps/bench/lib/bin.js`，保证
Runner 的临时工作目录就是任务工作目录（所有工具与产物都限制在其中）。

## 4. 关键设计

### 4.1 复用 coridis 而非自写循环

`agent.ts` 进程内挂载：`SessionStore → LlmService → SystemPromptService →
ToolsService → AgentRegistry → bench adapter + bench tools → agent-loop`，
然后 `ctx.agents.create({ cwd })` / `followup` / `whenIdle`。多步工具调用、
取消、错误处理全部复用 agent-loop；轨迹直接由 session 事件映射，不需要
重复实现循环。

### 4.2 模型字段策略

平台按 api_key 路由到指定模型，官方文档没有要求 Agent 传 `model`。因此请求体
默认不带 `model`；如果端点返回含 “model” 字样的 4xx，则用
`HB_BENCH_MODEL`（默认 `deepseek-chat`）重试一次，再失败就把端点错误原样抛出
（信息里已抹掉 key）。

### 4.3 工具集

**本地工具**（全部限制在任务工作目录，`execFile` 无 shell 拼接）：

| 工具 | 作用 |
|---|---|
| `write_file(path, text)` | 写 UTF-8 文本，自动建父目录；拒绝 `..` 逃逸 |
| `read_file(path)` | 读文本；二进制文件返回大小提示 |
| `list_files(path?)` | 列目录 |
| `ocr(path, pages?, lang?)` | 图片走 tesseract；PDF 走 pdftotext（文字层） |
| `download_image(url, filename?)` | 下载 http(s) 图片到工作目录顶层，作为产物提交；同名不同内容自动加 hash 后缀 |
| `web_search(query, max_results?)` | 调 `ctx.web` 搜索，最多 3 条来源、每条摘要 700 字符；同题重复查询返回短缓存提示 |
| `web_fetch(url, focus?)` | 调 `ctx.web` 抓取，按 `focus` 抽取相关句子（约 1200 字符）；同题重复 URL 返回短缓存摘要 |
| `shell(command)` | bash 单命令，60s 超时、输出 50k 字符上限 |

图片任务只使用 `ocr` 提取文字，不再注册 `read_image`；`download_image` 保留下载/交付图片产物。

**工具 schema 按题精简**（每次请求都会携带工具定义，少一个就少一份 token）：

| 题目特征 | 注册的本地工具 |
|---|---|
| 纯问答（无附件、无产物要求） | 不注册本地工具，只留 web 工具 |
| 带图片附件 | `ocr` |
| 出现“写入/保存/生成/导出 answer.txt”等 | `write_file`、`read_file`、`list_files` |
| 需要生成 PDF/CSV/图片/压缩包等非文本产物 | 再加 `shell` |
| 出现“下载图片/头像” | `download_image` |

判定是关键词启发式（[apps/bench/src/toolset.ts](../apps/bench/src/toolset.ts)），
偏保守；纯 Q&A 题因此只剩 `web_search` / `web_fetch`，每次请求少约 1–1.5k token。

**web 工具**（为 `websearch-bench@v1` 这类题库准备，按环境里的 key 自动装配）：

- 有 `DEEPSEEK_API_KEY` / `TAVILY_API_KEY` / `SERPER_API_KEY` 时挂载对应搜索
  provider；多于一个时同时挂 `web-search-multi` 并以 `searchProvider: multi`
  扇出，只有一个时直接选它；都没有则不注册 `web_search`；
- `web_fetch` 始终注册：有 `FIRECRAWL_API_KEY` 时 `fetchProvider: firecrawl`，
  否则走 `web-fetch-http`；
- `web_search` / `web_fetch` 由 bench 自己注册（不再挂 `@coridis/tool-web`），
  这样才能做结果抽取和同题去重。

Runner 只透传 `--baseurl/--key` 并继承宿主机环境（仅剥离 `BENCH_*` 三个 secret），
所以 `dsh` 启动时 `~/.bashrc` 里 `.coridis.env` 导出的搜索 key 对跑分可见。

`shell` 用于生成 `write_file` 写不出的产物（PDF/图片/压缩包）。跑分任务本身
在 Runner 的隔离临时目录里运行，但命令仍可能访问宿主机，属于平台题库的
既定风险；如不需要可改 `apps/bench/src/agent.ts` 中 `allowShell: false`。

### 4.4 附件处理

- 用魔数判定类型，最多下载 10 MiB/个；
- 文本直接内联（单个 ≤ 8k 字符，总计 ≤ 24k）；
- PDF 用 `pdftotext` 取前 5 页文字内联；
- 图片保存到 `.hb-attachments/N.<ext>`，模型用 `ocr` 提取其中文字；
- 轨迹里的用户消息只保留 `[附件 N]`，下载失败会写进 notes（标记外日志）。

### 4.4.1 Token 与超时控制

Agent 每一步都会把完整会话历史重新发给模型，搜索/抓取结果如果不治理，输入
token 会随步数近似平方增长。bench 侧的默认策略：

| 控制项 | 默认 | 作用 |
|---|---|---|
| 自适应上下文压缩 | 工具结果 ≤4 条：最近 2 条全文；>4 条：仅最近 1 条全文；更早的按 800→400→200 字符递减 | 历史越长压得越狠，避免长页面反复计费 |
| 引用/抓取规则 | 引用 URL 必须实际抓取过；搜索摘要已含具体答案且不引用 URL 时**不再抓取**；摘要不足、需要更多上下文或要引用时才 fetch | 减少不必要的抓取 |
| 工具 schema 精简 | 纯 Q&A 不注册本地工具；按附件/产物关键词按需注册 | 每次请求省约 1–1.5k token |
| `maxSteps` | 16 | 限制搜索/抓取轮次 |
| 步数耗尽兜底 | 撞到 `maxSteps` 时再做一次**禁用工具**的最终作答 | 避免提交空答案 |
| `maxParallelToolCalls` | 2 | 限制单步并发工具数 |
| 单次模型请求超时 | 60s | 防止一次卡死耗尽整题 |
| `web_search` 返回 | 最多 3 条来源，每条摘要 ≤700 字符 | 减少上下文 |
| `web_fetch` 输出 | 按 `focus` 抽取 ≤1200 字符（无 focus 取开头） | 减少上下文 |
| 同题去重 | 相同搜索词 / 相同 URL 第二次调用只返回短缓存提示 | 避免 NASA 式重复搜索 |
| token 用量记录 | 每次响应读 `usage`，写入 notes 和 `result.json` | 便于按题调优 |
| 搜索/HTTP 超时 | 20s（Firecrawl 30s，均不重试） | 控制单题总耗时 |
| `HB_BENCH_DEADLINE_MS` | `0`（关闭） | 软截止：到点取消并提交部分答案 |

建议：`websearch-bench@v1` 每题 180s，跑分前设置：

```sh
export HB_BENCH_DEADLINE_MS=150000
```

到点后 Agent 会取消当前 turn、等待 5 秒收尾，然后照常输出 `<hb_result>`
（答案取最后一条非空 assistant 文本），避免被 Runner SIGKILL 记为 `timeout`。
其它题库如果时限不同，把该值调到略低于题目时限即可；设为 `0` 或删除则关闭。

### 4.4.2 本地复盘（调试留存）

Runner 提交后会删除每题的临时工作目录。需要事后排查答案时，设置：

```sh
export HB_BENCH_ARTIFACT_DIR=$HOME/bench-artifacts
```

每题结束（成功或部分提交）后会复制到
`$HB_BENCH_ARTIFACT_DIR/<ISO 时间>-<prompt hash>/`：

```text
prompt.txt         # 平台原始题目（含附件链接）
model-prompt.txt   # 实际发给模型的提示（附件已下载/内联）
answer.txt         # 提交的 answer 字段
trace.jsonl        # 提交的轨迹
result.json        # outputs / notes 快照
outputs/           # 提交的产物文件
attachments/       # 自动下载的附件（如有）
```

只做本地复制，不影响提交内容与成绩；不设置该变量则完全关闭。

### 4.5 轨迹映射

| session 事件 | 轨迹行 |
|---|---|
| （启动） | `{role:'system', turn:0}` 写 persona |
| （准备阶段） | `{role:'user', turn:1}` 写去掉签名链接的提示词 |
| `assistant/message` | `{role:'assistant', content:text}`（可空串，但不能缺） |
| `tool/call` + `tool/result` | 合并成一条 `{role:'tool', name, arguments(对象), result(字符串), end_time}` |

- `seq` 连续自增；`end_time` 取 `max(now, time)`；
- 工具参数 JSON 解析失败时写 `{"_raw": "<原文>"}`（仍以 `{` 开头）；
- 轨迹在任务开始前就建立（system/user 两行先落盘），之后每产生一条事件
  **立即追加**，Runner SIGKILL 时留下的前缀仍然逐行合法；
- 文件**没有结尾换行**；超过 4 MiB 时追加一条 `system` 截断说明后停止。

### 4.6 产物收集与输出

- Runner 用 `filepath.Base` 在工作目录顶层读取每个 `path`，因此**只收集顶层
  普通文件**：跳过 `.` 开头的隐藏文件（含附件目录和轨迹本身）、名字含 `\`/`:`
  的文件、超过 12 MiB 的单文件；最多 100 个；
- 每个文件 `content` 统一填非空简介 `输出文件`；
- stdout 只输出 notes（`[hb] …`，已抹掉 key）+ 一对标记，标记内是**单行紧凑
  JSON**；失败时把错误同时写到 stdout（Runner 丢弃 stderr）并以非零状态码退出；
  `answer` 超 1 MiB 时截断。

## 5. 本地自测

不经过 Runner，模拟一次完整调用（示例用任意本地 mock `/chat/completions`
服务，第一响应返回 `write_file` 工具调用、第二响应返回答案）：

```sh
cd "$(mktemp -d)"
/root/agent-software/coridis/hb-agent \
  --baseurl "http://127.0.0.1:PORT/v1" \
  --key     "demo-key" \
  prompt    "求 19 与 23 的和，并把结果写入 answer.txt。"
```

检查点：

- stdout 中只有一对 `<hb_result>` / `</hb_result>`，内部是一个 JSON 对象；
- `answer` 非空字符串，`outputs[].path` 指向真实存在的文件，`content` 非空；
- `trace` 是绝对路径的 `.jsonl`，每行一个完整 JSON，`seq` 从 0 连续；
- stdout/stderr/轨迹中搜不到 `demo-key`；
- 进程自动退出且状态码为 0。

仓库内 `apps/bench/tests/` 已用 vitest 覆盖 args/adapter/trace/tools/
attachments/agent 集成（mock fetch，全离线）。

## 6. 验收标准

- `hb-agent` 能被 Runner 以 6 参数启动并自动退出；
- 请求打到 `<baseurl>/chat/completions`，Bearer 头正确，输出无 key 泄漏；
- 多步工具调用生成真实文件，产物、答案、轨迹符合协议严格校验；
- 附件链接不出现在轨迹里；私网附件地址不下发；
- 失败路径以非零状态码退出并给出可读错误；
- `npm run typecheck` / `npm test` / `npm run build` 通过。

## 7. 已知限制

- 轨迹只覆盖单轮（一题一 turn），`context` 角色暂不使用；
- PDF 扫描页在 bench 工具里只有 `pdftotext` 文字层，未做逐页渲染 OCR
  （仓库内 `@coridis/tool-ocr` 已有完整实现，需要时可移植）；
- 图片不能以像素形式发给 bench 模型（消息协议仍是文本），只能 OCR 或读路径；
- `shell` 默认开启且能访问宿主机文件系统，仅适合 Runner 隔离目录的题库环境；
- 模型字段：请求先不携带 `model`，端点拒绝时用 `HB_BENCH_MODEL`（默认
  `deepseek-chat`）重试一次；若平台模型名特殊，需在跑分前 `export HB_BENCH_MODEL=...`。

## 8. 实现记录

2026-12-10：新增 `apps/bench`（25 个离线测试）+ 根目录 `hb-agent` 包装；
`tsconfig.host.json` / `tsdown.config.ts` 注册新 app；`harness bench/` 加入
`.gitignore`。随后用 `nm`/`objdump` 对 Runner 二进制做了逐条反汇编核对
（`protocol.ValidateTrace`、`readAgentTrace`、`validateTraceRecord`、
`collectFiles`、`resultBody`），按二进制真实校验修正了：轨迹无结尾换行、
逐事件增量落盘、`end_time >= time`、tool 行 `arguments` 必须为对象且无
`content` 键、outputs 只收顶层文件、单文件 12 MiB 上限、模型字段省略优先 +
`HB_BENCH_MODEL`（默认 `deepseek-chat`）回退、stderr 被丢弃因此错误镜像到
stdout，并按环境 key 装配 web 搜索/抓取工具。

首轮跑分出现单题 `timeout` 与 token 偏高后，又加入：轨迹改为监听
`session/event` **实时追加**（被 SIGKILL 也能留下已完成步骤）、旧工具结果压缩
（最近 2 条全文、更早 800 字符）、`maxSteps` 10、并发 2、搜索 3 条/抓取 4000
字符、20–30s 无重试的网络超时，以及 `HB_BENCH_DEADLINE_MS` 软截止（到点取消
并提交部分答案，避免 SIGKILL 判 timeout）。随后增加 `HB_BENCH_ARTIFACT_DIR`
调试留存：每题复制 prompt/answer/trace/outputs/attachments 到持久目录，便于
事后逐题复盘（不影响提交）。曾加入 `read_image`（经平台端点做图片理解），
后按需求移除：图片只走 `ocr` 文字提取，`download_image` 保留用于图片产物。
第七题跑分暴露出 `maxSteps=10` 会把 NASA、知乎、网络梗题截成空答案，随后把
默认步数提高到 16，并在撞到步数上限时追加一次**无工具最终作答**（把已收集
证据交给模型收尾），trace 里补一条 assistant 记录后再提交。之后按 G→A→B→D
降低 token：G 记录每题 `usage`；A 让旧工具结果的截断上限随历史长度递减；
B 用 bench 自有 `web_fetch` 按 `focus` 只返回相关句子；D 对同题重复搜索词和
URL 返回短缓存提示（同时不再挂 `@coridis/tool-web`）。随后再按题目关键词精简
本地工具 schema（纯 Q&A 只剩 web 工具），并把抓取规则从“事实题必须 fetch”
放宽为“摘要已足够且不引用 URL 时不 fetch”。用本地 mock OpenAI 服务完成端到端冒烟（写文件、
轨迹、单行紧凑标记、key 无泄漏、exit 0）。未修改任何 `packages/core` 文件。
