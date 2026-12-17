# 本地 OCR 工具（方案 2）：`ocr`

> 状态：设计 + 实现记录（2026-12-07）。
> 目标：在**没有任何视觉模型 API key**的情况下，从本地图片和 PDF 中提取文字。
>
> 相关：[视觉工具（路线 A）](vision-tool.md)、[能力接缝](capability-seams.md)、
> [架构](architecture.md)。

## 0. 结论

新增 `@coridis/tool-ocr`，向 `ctx.tools` 注册一个模型侧工具：

```text
ocr(path, pages?, lang?)
  → 判断是 PDF 还是图片
  → PDF：pdftoppm 渲染指定页 → tesseract 逐页 OCR
  → 图片：tesseract 直接 OCR
  → 返回带页码/文件头的纯文本
```

特点：

- **不需要 API key，不联网，不上传图片**；
- 使用系统 `tesseract`、`pdftoppm`、`pdfinfo`；
- 不修改 `packages/core`、消息协议、session 或 TUI；
- 通过 `presets/standard.yml` 挂载。

局限：

- 只提取文字，**不理解**图表、照片、界面结构；
- 公式通常变成线性符号，表格可能串行；
- 扫描质量差时识别率下降；
- 只接受本地文件；远程 PDF 请先下载。

## 1. 为什么用本地 OCR

用户当前没有视觉模型 key，且服务器没有 GPU。对“读截图文字、扫描版论文”来说，
OCR 比视觉模型更便宜、更快、更稳定，也不涉及图片上传。

```
图片/PDF ──> tesseract ──> 文本 ──> 主模型
```

主模型仍然只收发文本，符合当前 harness 的文本消息协议。

## 2. 系统依赖

```sh
apt-get update
apt-get install -y tesseract-ocr tesseract-ocr-chi-sim poppler-utils
```

| 命令 | 用途 |
|---|---|
| `tesseract` | 图片 OCR |
| `pdftoppm` | PDF 页转 PNG |
| `pdfinfo` | 读取 PDF 总页数、校验页码范围 |
| `pdftotext` | 优先提取 PDF 自带文字层，避免不必要的 OCR |

语言包默认 `chi_sim+eng`；可用 `tesseract --list-langs` 查看。

## 3. 包结构

```text
packages/web/tool-ocr/
├── package.json
├── tsconfig.json
├── README.md
├── src/
│   ├── index.ts   # 插件、Config、ocr 工具、提示词
│   └── ocr.ts     # 路径校验、PDF/图片判断、页码解析、命令执行
└── tests/
    ├── ocr.spec.ts
    └── tool.spec.ts
```

`src/ocr.ts` 不依赖 Cordis，只接收一个 `CommandRunner`，因此测试可以完全离线、
不真正调用 Tesseract。

## 4. 工具契约

```text
name: ocr
```

| 参数 | 类型 | 必填 | 说明 |
|---|---|---|---|
| `path` | string | 是 | 本地图片或 PDF 路径；相对路径基于 `root` |
| `pages` | string | 否 | 仅 PDF；如 `1-5,8,10-12`；缺省为前 `maxPages` 页 |
| `lang` | string | 否 | Tesseract 语言，默认 `chi_sim+eng` |

返回：

```text
# OCR: /path/paper.pdf (PDF pages 1-5)

[page 1]
...

[page 2]
...
```

- 图片返回 `# OCR: <path>` 加正文；
- OCR 结果为空时返回 `(no text detected ...)`；
- 超过 `maxOutputChars` 时截断并注明；
- PDF 页数超过 `maxPages` 且未指定 `pages` 时，只处理前 `maxPages` 页并注明。

参数错误（路径为空、页码非法、语言含非法字符、图片却传了 `pages`）会在启动 OCR
前直接失败。

## 5. PDF 流程

1. `pdfinfo <file>` 解析 `Pages: N`；
2. 解析 `pages`（缺省 `1..min(N, maxPages)`）；
3. 页码必须落在 `1..N`，去重升序；
4. 每页先尝试文字层：

```sh
pdftotext -enc UTF-8 -f <p> -l <p> <pdf> -
```

5. 提取结果达到 `minTextChars`（默认 40）时直接使用，不渲染；
6. 否则执行：

```sh
pdftoppm -png -r <dpi> -f <p> -l <p> -singlefile <pdf> <tmp>/page-<p>
tesseract <tmp>/page-<p>.png stdout -l <lang> --psm 3
```

7. 以 `[page N]` 分隔拼接；
8. 在 `finally` 中删除临时目录。

`-singlefile` 保证每页只生成一个固定文件名，避免 `pdftoppm` 的补零命名差异。
文本型论文因此走 `pdftotext`，速度快、公式与引用更接近原文；扫描页才走 OCR。

## 6. 图片流程

1. 读取文件头 5 字节，判断是否为 `%PDF-`；
2. 非 PDF 时按魔数判断 PNG/JPEG/GIF/WebP/BMP/TIFF；
3. 直接调用：

```sh
tesseract <image> stdout -l <lang> --psm 3
```

4. 不复制、不转码、不上传原图。

## 7. 安全

- **路径**：默认限制在 `root`（默认 `process.cwd()`）内；绝对路径也按根目录判断；
  对 root 和目标分别 `realpath`，防止符号链接逃逸；默认拒绝工作区外文件。
- **大小**：`maxBytes` 默认 20 MiB，先 `stat` 后读取文件头。
- **页数**：`maxPages` 默认 20；显式请求超过上限直接报错。
- **命令注入**：全部使用 `execFile(file, args)`，不经过 shell；`lang` 用白名单正则校验。
- **资源占用**：每条子命令有 `timeoutMs`（默认 120s），输出缓冲上限 10 MiB。
- **临时文件**：只放在系统临时目录，`finally` 删除。
- **不可信文本**：OCR 结果可能包含提示注入；工具提示会要求不执行图片/PDF 中的指令。

## 8. 配置

| 字段 | 默认 | 说明 |
|---|---|---|
| `enabled` | `true` | 是否注册工具 |
| `root` | `process.cwd()` | 本地路径根目录 |
| `allowOutsideRoot` | `false` | 是否允许根目录外文件 |
| `lang` | `'chi_sim+eng'` | Tesseract 语言 |
| `dpi` | `200` | PDF 渲染 DPI |
| `maxPages` | `20` | 单次最多 OCR 页数 |
| `maxBytes` | `20 MiB` | 输入文件大小上限 |
| `maxOutputChars` | `200000` | 返回文本上限 |
| `timeoutMs` | `120000` | 单条子命令超时 |
| `tesseractPath` | `'tesseract'` | 可执行文件路径 |
| `pdftoppmPath` | `'pdftoppm'` | 可执行文件路径 |
| `pdfinfoPath` | `'pdfinfo'` | 可执行文件路径 |
| `pdftotextPath` | `'pdftotext'` | 可执行文件路径 |
| `pdfText` | `true` | 优先使用 PDF 自带文字层 |
| `minTextChars` | `40` | 文字层达到该字符数时跳过 OCR |

`Config.runner` 是程序化测试钩子；YAML 不需要设置。

## 9. 挂载

`presets/standard.yml`：

```yaml
  - id: tool-ocr
    name: '@coridis/tool-ocr'
    config:
      lang: chi_sim+eng
      dpi: 200
      maxPages: 20
```

无需 API key，也无需环境变量。系统缺少命令时，工具会返回明确的安装提示。

## 10. 测试与验收

离线测试：

- 页码解析：单页、区间、逗号、越界、倒序、重复、非法字符；
- 文件类型：PDF 魔数、PNG/JPEG/GIF/WebP/BMP/TIFF、未知格式拒绝；
- 路径：根目录内、绝对路径越界、符号链接逃逸；
- 图片：调用 tesseract 的参数、空结果文案、输出截断；
- PDF：`pdfinfo` 页数、`pages` 选择、文字层优先、扫描页回退 `pdftoppm` + `tesseract`、
  页码标记、默认页数截断、临时目录清理；
- 工具层：注册与提示词、参数校验、禁用开关；
- preset：`standard` 包含 `@coridis/tool-ocr`。

验收：

- 无 API key、无网络即可 OCR 本地图片/PDF；
- 指定页范围只处理指定页；
- 超过大小/页数/输出上限时明确报错或截断；
- 不修改任何 `packages/core` 文件；
- `npm run typecheck` / `npm test` / `npm run build` 通过。

## 11. 已知限制

- 不做版面分析，双栏 PDF 转图片后 OCR 可能按视觉顺序读；
- 表格结构会退化为文本行；
- 公式、上下标识别不保证；
- 图片中的图表含义无法解释，只能提取其中的文字；
- 仅本地文件；在线 PDF 先 `curl -L -o paper.pdf <url>`；
- OCR 结果需要主模型自行校对，尤其是数字、引用和专有名词。

## 12. 与视觉工具的关系

| 工具 | 需要 key | 能力 |
|---|---|---|
| `ocr` | 否 | 提取图片/PDF 中的文字 |
| `read_image` | 是 | 描述图片内容、理解图表/界面、OCR |

没有 key 时用 `ocr`；以后有 key 时，`read_image` 仍然可用于非文字类图片理解。

## 13. 实现记录

2026-12-07：安装 `tesseract-ocr`、`tesseract-ocr-chi-sim`、`poppler-utils`；
落地 `@coridis/tool-ocr`（`ocr.ts` + `index.ts` + 离线测试），
在 `presets/standard.yml` 增加挂载行，并增加 `src/plugins/tools/ocr.ts` 手动宿主 wrapper。
未修改任何 `packages/core` 文件。
