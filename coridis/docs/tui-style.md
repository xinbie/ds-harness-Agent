# TUI 视觉规范（Claude Code 风格单栏界面）

> 参考视觉：Claude Code v2.1.x 的终端首屏与对话界面。
> 目标是复刻它的**单栏、黑底、珊瑚色品牌、顶部 prompt、底部状态栏**语言，
> 而不是复刻某个具体产品。产品名、版本号和模型信息仍由 coridis 自己提供。

这份文档是 TUI 的唯一视觉依据。`@coridis/tui-theme`、`@coridis/tui-components`
和 `@coridis/tui-app` 的实现必须与这里一致；改视觉时先改本文档，再改代码和测试。

## 1. 设计原则

1. **单栏**：没有侧边栏、没有 hero、没有输入卡。整个终端只有一列内容。
2. **黑底**：画布接近纯黑，层级靠留白、明度和 1 行分隔线表达，不靠阴影和圆角。
3. **品牌珊瑚色用于交互，字标用浅蓝**：帮助键位与运行中状态使用 brand；蓝色徽章只留给底部模式；顶部字标使用 mark/markBright/markDim 浅蓝三色向上的流动带。
4. **prompt 在顶部**：banner 和分隔线之后立刻是输入行，transcript 向下增长。
5. **固定 chrome**：banner、上下分隔线、footer 不随内容滚动。
6. **可降级**：truecolor → 256 色 → 单色；任何状态都不能只靠颜色表达。
7. **不冒充产品**：布局可以参考，但标题写 `coridis v<version>`，不写 `Claude Code`。

## 2. 色板

### 2.1 核心 Token

| Token | Hex | 256 近似 | 用途 |
|---|---|---|---|
| `bgBase` | `#0C0C0C` | 232 | 全屏画布、transcript、prompt、footer |
| `bgSidebar` | `#111111` | 233 | 保留给未来的分区表面，当前不用 |
| `bgCard` | `#1A1A1A` | 234 | 帮助浮层、代码块、需要抬升的表面 |
| `bgRaised` | `#242424` | 235 | 悬停/按下表面（当前未使用） |
| `bgSelected` | `#262626` | 235 | 选中行（当前未使用） |
| `bgBadge` | `#2F5D8A` | 67 | footer 左侧模式徽章 |
| `borderSubtle` | `#2B2B2B` | 235 | banner 下方、footer 上方的分隔线 |
| `borderStrong` | `#414141` | 238 | 帮助浮层边框、强分隔 |
| `textPrimary` | `#F2F0ED` | 231 | 标题、用户/助手正文、光标 |
| `textSecondary` | `#B8B4AE` | 187 | 模型/effort/计费行、prompt 标记、模式文字 |
| `textMuted` | `#8A8680` | 145 | 工作目录、footer 提示、工具与系统行 |
| `textFaint` | `#5C5954` | 102 | 占位符、禁用态、非信息性装饰 |
| `brand` | `#D97757` | 174 | 帮助键位、强调 |
| `brandBright` | `#E89275` | 216 | 品牌悬停/高亮 |
| `brandDim` | `#A85B43` | 137 | 品牌弱化态 |
| `markBright` | `#CFE8FF` | 195 | 顶部字标流动带亮色 |
| `mark` | `#9CCBFF` | 153 | 顶部字标流动带主色 |
| `markDim` | `#6FA9E0` | 110 | 顶部字标流动带暗色 |
| `accent` | `#D97757` | 174 | 与 brand 同值，语义别名 |
| `accentHover` | `#E89275` | 216 | 强调面悬停 |
| `accentActive` | `#B45F45` | 173 | 强调面按下 |
| `accentText` | `#E0A18A` | 181 | 运行中状态、强调文字 |
| `accentBadgeText` | `#F4F8FC` | 231 | 蓝色徽章上的文字 |

### 2.2 语义色

| Token | Hex | 256 近似 | 用途 |
|---|---|---|---|
| `success` | `#7FB08A` | 109 | diff 新增、成功 |
| `warning` | `#D2B07A` | 180 | 审批、警告 |
| `danger` | `#E08A8A` | 181 | diff 删除、错误行 |
| `info` | `#8FA9CC` | 146 | 提示、进度 |

### 2.3 对比度

正文 ≥ 7:1，辅助文字 ≥ 4.5:1：

| 组合 | 对比度 |
|---|---|
| `textPrimary` on `bgBase` | 17.2:1 |
| `textSecondary` on `bgBase` | 9.5:1 |
| `textMuted` on `bgBase` | 5.4:1 |
| `brand` on `bgBase` | 6.3:1 |
| `accentText` on `bgBase` | 9.0:1 |
| `accentBadgeText` on `bgBadge` | 6.4:1 |
| `textSecondary` on `bgCard` | 8.4:1 |
| `textMuted` on `bgCard` | 4.8:1 |

`textFaint` 在 `bgBase` 上约 2.8:1，只允许用于占位符和禁用态。

## 3. 字体与排版

- 终端只有等宽字体：用**明度、加粗、留白**建立层级，不用字号和斜体。
- 产品名：`textPrimary` + bold；模型行：`textSecondary`；工作目录：`textMuted`。
- 正文左对齐，不居中；除 footer 右侧状态外不做右对齐。
- 内容不设固定最大宽度：banner、分隔线、prompt、footer 都铺满终端宽度。
- 长文本按显示宽度换行；单行截断统一用 `…`；CJK 按 2 列计算。
- 行高固定 1 行；banner 固定 3–4 行；组件内部不插入无意义空行。
- 不模拟 GUI 的圆角、阴影、渐变和径向光晕。

## 4. 布局

### 4.1 标准屏幕（推荐 ≥ 60×14）

```text
      ▄▄▄▄▄▄▄██    █▄
   ▄████████████▄  ██████
  ▄███████████████▄ ▀███▀  coridis v0.0.0
  ██     ▀▀█████▀▀█████    deepseek-chat with medium effort · API Usage Billing
  ███       ▀████▄████▀    /workspace/bidding
   ███       ▀███████▀
    ▀███▄▄███▄▄▀████▄▄
      ▀▀▀███████▀  ▀▀▀
──────────────────────────────────────────────────────────────────────────────
╭────────────────────────────────────────────────────────────────────────────╮
│ > █                                                                        │
│ Enter send · Ctrl+C stop                                      [ Stop ]     │
╰────────────────────────────────────────────────────────────────────────────╯
   hello
   hi there

   ▸ web_fetch {"url":"https://example.com"}
   ▸ web_fetch → Example page
   ✗ network unavailable
   * Working…

──────────────────────────────────────────────────────────────────────────────
 ▐M▌ manual mode on · ? for shortcuts · ← for agents      Auto-updating...
```

- `header`：banner。宽度 ≥ 80 且高度 ≥ 28 时 9 行（8 行鲸鱼标 + 右侧文本 + 1 行留白）；
  否则 3–4 行且隐藏鲸鱼标，把高度让给 transcript（短屏才能同时看到多轮工具调用）。
- `ruleTop`：banner 下方 1 行全宽分隔线，字符 `─`，颜色 `borderSubtle`。
- `composer`：panel 顶部，最少 1 行、最多 5 行；输入变长时向下扩展。
- `body`：prompt 下方到 footer 分隔线之间的剩余空间；transcript 底部对齐。
- `ruleBottom`：footer 上方 1 行全宽分隔线。
- `status`：最底部 1 行 footer。
- 空会话与有会话的唯一区别是 body 里有没有 transcript；prompt 和 footer 位置完全不变。

### 4.2 窄屏（< 60 列）

```text
  coridis v0.0.0
  deepseek-chat with medium effort
  /workspace/bidding
────────────────────────────────
 > █

────────────────────────────────
 [M] manual mode on · ? for shortcuts
```

- 宽度 < 80 或高度 < 12 时隐藏鲸鱼标，文本从第 2 列开始。
- banner 副标题和 footer 提示按可用宽度截断，右侧状态优先保留。
- 不引入侧边栏抽屉；单栏结构在窄屏保持不变。

### 4.3 极窄/极矮（< 40 列或 < 10 行）

- 仍需保证 footer 和上下分隔线可见。
- prompt 始终优先于装饰性 banner 内容；banner 可退化为 1–2 行。
- 最小可用目标尺寸：40×10。

## 5. 组件规范

### 5.1 Banner(顶部品牌区)

- 顶部标记是 **DeepSeek 鲸鱼 logo 的半块字符画**：23 列 × 8 行，起点 `x=2`，
  占原来的 DEEPSEEK 字标位置；由 `█`（整格）、`▀`（上半格）、`▄`（下半格）组成，
  ASCII 降级时所有实心格改用 `#`。
  - 形状来自官方鲸鱼图形，可直接在字符画数组中调整；保持 23×8 占用不变。
  - 右侧文本区从 `x=27` 开始，标题行与鲸鱼标第 3 行对齐（banner 第 2 行）。
- 颜色只有三档浅蓝，取自色板：`markBright` / `mark` / `markDim`。按**行**取色
  （同一行同一个颜色，竖直方向三色循环），每 240ms 向上移动一档——即每一行取它下面
  一行的颜色，形成向上流动的三色带。
  - 不使用彩虹色，不新增色板；单色终端由渲染层降级为亮/暗。
  - 动画由 app 层以约 120ms 周期推进时钟并重绘；frame diff 只在颜色变化时输出。
- 布局随终端尺寸自适应：
  - 宽屏（宽度 ≥ 80 且高度 ≥ 28）：banner 9 行（8 行鲸鱼标 + 1 行留白），文本三行在右。
  - 窄屏（< 80 列）或高度不足：隐藏鲸鱼标，文本从 `x=2` 开始，banner 3–4 行。
- 第一行：`coridis v<version>`，`textPrimary` + bold，位于鲸鱼标右侧。
- 第二行：`<model> with <effort> effort · <billing>`，`textSecondary`。
  - 默认：`deepseek-chat with medium effort · API Usage Billing`。
- 第三行：工作目录原文，`textMuted`。不缩写成最后一级目录。
- 文本区域右侧至少留 1 列内边距；超出宽度用 `…` 截断。

### 5.2 分隔线

- 全宽 1 行，`─`；ASCII 降级为 `-`。
- 颜色只用 `borderSubtle`，不承载状态信息。
- 上下各一条；footer 与内容之间必须有分隔线。

### 5.3 Composer / Prompt（输入框）

- 圆角框包住输入区与操作行，左右各留 1 列外边距；框体用浅蓝：
  空闲 `markDim`，运行中 `mark`。ASCII 降级为 `+ - |`。
- 框内第一行起：`> ` 标记（`textSecondary`）+ 输入文本（`textPrimary`）；
  光标是实心方块 `█`，与文字同色。
- 输入 1–5 行；按显示宽度硬换行（CJK 2 列），续行缩进 2 列；超出内部滚动并保持光标可见。
- 最后一行是操作行：
  - 左侧状态：空闲 `Enter send · Ctrl+C stop`（`textFaint`），运行中 `Working…`（`mark`）。
  - 右侧 `[ Stop ]` 按钮（固定 8 列）：运行中 `markDim` 背景 + bold；空闲为 dim `textFaint`。
- 点击 `[ Stop ]` 或在运行中按 `Ctrl+C` 会中止当前 turn：不产生错误行、不设置
  `lastError`，transcript 追加一行 `• cancelled by user`；空闲时 `Ctrl+C` 退出。
- 允许的尺寸：宽度 ≥ 12 且高度 ≥ 4；更小尺寸降级为旧的无框 `> ` 行。
- 输入框固定在 banner/分隔线下方，不随 transcript 滚动。

### 5.4 Transcript（会话内容）

- 区域在 prompt 下方、下分隔线上方；内容**底部对齐**，只绘制能放下的最后若干行。
- 鼠标滚轮向上查看更早内容，向下回到底部；滚动时 footer 右侧显示 `↑ N lines`。
- 新消息提交或 `Ctrl+L` 清空后回到实时底部；滚动位置在窗口缩放时自动收敛到有效范围。
- 用户消息：前缀 `> `，正文 `textPrimary`；与 prompt 的 `>` 形成同一视觉语言。
- 助手消息：无前缀（两个空格缩进），正文 `textPrimary`。
- 工具调用：前缀 `  ▸ `，正文 `名称 参数`，`textMuted`；ASCII 前缀 `  > `。
- 工具结果：前缀 `  ▸ `，正文 `名称 → 结果`；错误结果使用 `  ✗ ` 和 `danger`。

#### 5.4.1 Markdown 渲染（assistant 消息）

助手消息按轻量 Markdown 渲染；用户、工具、系统的正文保持原样，不做解析：

| 语法 | 渲染 | 样式 |
|---|---|---|
| `# 标题` … `######` | 去掉 `#` 标记 | `mark`（浅蓝）+ bold |
| `**粗体**` | 去标记 | `mark`（浅蓝）+ bold |
| `*斜体*` / `_斜体_` | 去标记 | `textPrimary` + dim（终端无斜体属性时的降级） |
| `` `行内代码` `` | 去反引号 | `textSecondary` on `bgCard` |
| ``` 围栏代码块 ``` | 去围栏，保留原文；块内不解析其它 Markdown | `textSecondary` on `bgCard`，左侧 1 列内边距 |
| `- 列表` / `1. 列表` | 保留标记，超出宽度时按标记宽度缩进续行 | 标记 `brand`，正文 `textPrimary` |
| `> 引用` | 前缀 `│ `（ASCII `\| `） | 前缀与正文 `textMuted` |
| `---` / `***` | 全宽分隔线 | `borderStrong` |
| `[文字](url)` | 显示文字，URL 不同则追加 ` (url)` | 文字 `mark`（蓝），URL `markDim`（深蓝） |
| 裸网址 `https://…` | 自动识别并保留原文 | `mark`（蓝）；工具结果里的裸网址同样高亮 |

- 换行按显示宽度计算（CJK 2 列）；连续空行合并为 1 行，行尾空行丢弃。
- 渲染在 2000 行处截断并追加 `…` 行；不支持表格、HTML、嵌套强调、图片。
- Markdown 只影响显示；Session 日志保存模型原始文本。
- 工具调用只显示 1 行参数（最多 160 字符，超出 `…`）；工具结果最多 2 行 / 200 字符。
  完整内容保留在 Session 日志和模型上下文中。
- 工具行与相邻的 assistant 段落之间不插空行（call → result → 下一条 prose 连续排列），
  只有两段非工具内容之间才空 1 行。这样 24 行终端也能同时看到多轮工具调用。
- 系统消息：前缀 `  • `（ASCII `  * `），`textMuted`。
- 错误：前缀 `  ✗ `（ASCII `  x `），`danger`。
- 运行中：最后一行 `◐ Working…`（ASCII `* Working…`），颜色 `accentText`。
- 连续消息之间空 1 行；换行后的续行不重复前缀，只保留缩进。
- 代码块、diff、审批沿用 `bgCard` + `borderStrong`，但不得破坏单栏宽度。

### 5.5 Footer / Status Bar

- 固定最底部 1 行，背景 `bgBase`。
- 左侧：
  - 模式徽章：Unicode `▐M▌`，ASCII `[M]`；背景 `bgBadge`，文字 `accentBadgeText` + bold。
  - 模式文本：`<mode> on · `，默认 `manual mode on · `，颜色 `textSecondary`。
  - 快捷键提示：`? for shortcuts · ← for agents`，`textMuted`；空间不足时截断。
- 右侧：默认 `Auto-updating...`，运行中改为 `Working…`；颜色 `textMuted` / `accentText`。
- 右侧状态优先保留；左侧提示可被压缩，不能让右侧溢出。
- footer 不显示 workspace、model、token 用量；这些信息已经在 banner 中。

### 5.6 帮助浮层

- 覆盖 prompt 到下分隔线之间的区域，`bgCard` 表面、`borderStrong` 边框。
- 宽度最多 58 列，高度最多 12 行；居中。
- 标题 `Keys`，`textPrimary` + bold；键位列 `brand`，说明列 `textSecondary`。
- 只做快捷键说明，不引入新的导航层级。

### 5.7 行内错误

- 错误文本绘制在 transcript 区域最后一行，`✗ message`，颜色 `danger`。
- 不改变 footer；不弹出模态框。

## 6. 交互状态

| 状态 | 表现 | 非颜色标记 |
|---|---|---|
| 空会话 | banner + prompt + 空 body + footer | `>` 与 `█` |
| 输入中 | prompt 文本增长，必要时扩展到 5 行 | 方块光标 |
| 运行中 | transcript 末尾 `◐ Working…`，footer 右侧 `Working…`，输入框 `[ Stop ]` 高亮 | 旋转图标 + 高亮按钮 |
| 已滚动 | transcript 显示更早内容，footer 右侧 `↑ N lines` | `↑` |
| 出错 | body 最后一行 `✗ message` | `✗` |
| 帮助打开 | 居中 `Keys` 浮层覆盖 panel | 边框 + 标题 |
| 窄屏 | 隐藏鲸鱼标，截断副标题/提示 | 文本仍从第 2 列开始 |

焦点/选中态不能只靠颜色表达；必须同时使用 `> `、`█`、`▸`、`✗` 或 bold。

## 7. 键盘语义

| 键 | 行为 |
|---|---|
| `Enter` | 提交 prompt |
| `Shift+Enter` / `Ctrl+J` | 插入换行（Shift+Enter 需要终端支持） |
| `?` | prompt 为空时打开/关闭帮助；有输入时作为普通字符 |
| `Ctrl+G` | 打开/关闭帮助 |
| `Ctrl+C` | 运行中中止当前 turn；空闲时退出 |
| `Ctrl+L` | 清空 transcript，回到空会话 |
| 鼠标滚轮 | 向上查看历史，向下回到底部 |
| 鼠标点击 `[ Stop ]` | 运行中中止当前 turn |
| `Ctrl+D` | 退出 |
| `Esc` | 帮助打开时先关闭帮助；空闲时退出 |
| `←` / `→` / `Home` / `End` | 移动光标 |
| `Backspace` / `Delete` | 删除字符 |

`? for shortcuts · ← for agents` 是 footer 的固定提示；`← for agents` 为后续多 agent
切换预留，当前不实现切换逻辑。

## 8. 终端适配

- **颜色能力**：`COLORTERM=truecolor|24bit` 用 24 位；否则用 256 色表；
  `NO_COLOR` / `FORCE_COLOR=0` 时全部降级为 default/bold/dim。
- **SGR 示例**：
  ```text
  primary text  \x1b[38;2;242;240;237m
  secondary     \x1b[38;2;184;180;174m
  muted         \x1b[38;2;138;134;128m
  brand         \x1b[38;2;217;119;87m
  badge bg      \x1b[48;2;47;93;138m
  base bg       \x1b[48;2;12;12;12m
  reset         \x1b[0m
  ```
- **Unicode 降级**：`█` → `#`（光标仍可用实心块或反显），`─` → `-`，
  `▸` → `>`, `✗` → `x`, `◐` → `*`, `▐M▌` → `[M]`。
- **性能**：使用 CellBuffer + 行级 diff；支持同步输出时用
  `\x1b[?2026h` / `\x1b[?2026l` 包裹一帧，避免闪烁。
- **选择与复制**：不要给整行铺背景；只有徽章、帮助浮层等小面积使用背景色。
- **不滚动终端 scrollback**：使用 alternate screen，退出时恢复。

## 9. 实现映射

| 视觉元素 | 组件 | 视图 |
|---|---|---|
| banner | `packages/tui/components/src/banner.ts` | `apps/tui/src/views/chrome.ts` |
| 分隔线 | `drawRule` | `apps/tui/src/views/chrome.ts` |
| prompt | `packages/tui/components/src/composer.ts` | `empty-session.ts` / `active-session.ts` |
| transcript | `packages/tui/components/src/transcript.ts` | `active-session.ts` |
| footer | `packages/tui/components/src/status-bar.ts` | `chrome.ts` |
| 帮助 | — | `apps/tui/src/views/help.ts` |
| 错误行 | — | `apps/tui/src/views/error-line.ts` |

旧的 `sidebar.ts`、`hero.ts`、`chips.ts` 是上一版 Codex/DSH 风格的遗留组件，
当前 shell 不再使用；在确认没有外部消费者之前先保留，但新界面不得再引用。

## 10. Do / Don't

**Do**

- 让 banner、prompt、footer 在全宽上对齐。
- 用 `> ` 同时标记 prompt 和用户消息，建立统一语言。
- 用留白和 `borderSubtle` 分隔线分层。
- 在所有状态上同时给出颜色和字符标记。

**Don't**

- 不要恢复侧边栏、hero、输入卡、工具栏或发送按钮。
- 不要给 prompt 加边框或背景块。
- 不要把 footer 做成 workspace/model 信息栏。
- 不要使用高饱和蓝/绿/红铺大面积背景。
- 不要在 banner 里写 `Claude Code`；产品名必须是 coridis。
- 不要照搬截图的渐变光晕；终端保持纯色。
