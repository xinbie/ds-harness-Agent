# 图片下载与交付：`download_image`

> 状态：设计 + 实现记录（2026-12-07）。
> 目标：让 Agent 能把爬取/搜索到的图片**下载成真实文件**并返回本地路径，
> 而不是只能说“我不能提供图片”。
>
> 实现位置：`@coridis/tool-vision`（与 `read_image` 同一个媒体工具包）。
> 相关：[视觉工具](vision-tool.md)、[能力接缝](capability-seams.md)。

## 0. 结论

新增模型侧工具：

```text
download_image(url, filename?)
  → 校验 http(s) URL、私网地址、重定向、大小
  → 下载图片字节
  → 魔数嗅探 PNG/JPEG/GIF/WebP
  → 保存到 $CORIDIS_DATA_DIR/artifacts/
  → 返回绝对路径、来源、类型、大小、sha256
```

关键点：

- **不需要视觉模型 API key**；
- **不需要让主模型看图**；
- 不修改 `packages/core`、消息协议、session、TUI；
- 只解决“媒体输出/文件交付”，不是图像理解。

## 1. 为什么需要它

当前工具链的输出都是文本：

- `web_search` / `web_fetch` 返回文字，不保存二进制；
- `read_image` 是图片输入，需要视觉 API key；
- `ocr` 只提取文字；
- TUI 只渲染文本。

因此用户要“某人的头像/这张图”时，模型即使找到图片 URL，也没有保存和交付通道。

正确的链路：

```text
用户：把某个头像给我
  → web_search / 已知页面得到图片 URL（文本）
  → download_image(url)
  → /repo/.dsh/artifacts/<hash>.jpg
  → 模型把路径返回给用户
```

主模型全程不需要看到图片像素。

## 2. 工具契约

| 参数 | 类型 | 必填 | 说明 |
|---|---|---|---|
| `url` | string | 是 | 绝对 `http(s)` 图片 URL |
| `filename` | string | 否 | 可选文件名；扩展名会按实际图片类型修正 |

返回示例：

```text
Downloaded image: /root/agent-software/coridis/.dsh/artifacts/8f3a...c2.jpg
source: https://example.com/avatar.jpg
type: image/jpeg
size: 48.2 KiB
sha256: 8f3a...（64 位）
```

## 3. 保存策略

默认目录：

```text
$CORIDIS_DATA_DIR/artifacts
```

`dsh` 启动时把 `CORIDIS_DATA_DIR` 指向 `<repo>/.dsh`，所以默认是：

```text
<repo>/.dsh/artifacts/<sha256 前 16 位>.<ext>
```

规则：

- 未提供 `filename`：内容寻址命名，同一图片重复下载复用同一文件；
- 提供 `filename`：清洗路径分隔符、控制字符和开头点号，最多 80 字符；
- 同名但内容不同：追加 `-<sha256 前 8 位>`，避免覆盖；
- 写入使用临时文件 + rename，避免半写入；
- 扩展名由魔数决定，不信任 URL 后缀或 `content-type`。

## 4. 下载安全

复用 `read_image` 的图片加载器：

- 只允许 `http:` / `https:`；
- 默认拒绝 localhost、私网 IPv4、IPv6 ULA/链路本地、`.internal` / `.local` / `.lan`；
- 手动跟随重定向，最多 3 跳，每一跳重新校验；
- 校验 `content-length`，流式读取并在超过 `downloadMaxBytes` 时中止；
- 默认上限 10 MiB；
- 超时使用 `timeoutMs`；
- 只接受 PNG/JPEG/GIF/WebP，HTML/JSON/压缩包等直接报错；
- 不保存 SVG（可能含脚本），也不做格式转换。

## 5. 配置

在 `presets/standard.yml` 的 `tool-vision` 行：

```yaml
  - id: tool-vision
    name: '@coridis/tool-vision'
    config:
      provider: openai
      model: gpt-4o
      apiKeyEnv: OPENAI_API_KEY
      download: true
      artifactDir: /root/agent-software/coridis/.dsh/artifacts
      downloadMaxBytes: 10485760
```

| 字段 | 默认 | 说明 |
|---|---|---|
| `download` | `true` | 是否注册 `download_image` |
| `artifactDir` | `$CORIDIS_DATA_DIR/artifacts` | 保存目录 |
| `downloadMaxBytes` | 10 MiB | 单张图片上限 |
| `allowUrl` | `true` | 是否允许 URL 下载 |
| `allowPrivateHosts` | `false` | 是否允许内网 URL |
| `timeoutMs` | 60000 | 下载超时 |

`read_image` 和 `download_image` 可以独立开关：

```yaml
download: true
enabled: true   # read_image 仍然注册
```

关闭整个媒体包：`enabled: false`。

## 6. 使用示例

```text
帮我把这张图下载下来：
https://example.com/avatar.jpg
```

模型调用：

```json
{"url":"https://example.com/avatar.jpg","filename":"avatar"}
```

TUI 返回：

```text
Downloaded image: /root/agent-software/coridis/.dsh/artifacts/avatar.jpg
...
```

用户可以直接用文件管理器/`cp`/图片查看器打开该路径。当前 TUI 不内联渲染图片；
如果需要终端里直接显示，需要额外的 sixel/kitty/iTerm2 图片渲染层。

## 7. 与微博头像场景的关系

工具能解决“下载并保存”，但**不解决“找到正确 URL”**：

- 微博有反爬、登录和频控，直接抓主页可能失败；
- 需要先通过搜索引擎、公开页面或微博 API 得到头像 URL；
- 头像属于他人肖像，仅建议个人查看；商用/再发布需授权，并遵守微博 ToS。

因此完整链路是：

```text
图片 URL 来源（搜索/页面解析）+ download_image（下载保存）
```

`download_image` 本身不绕过登录、验证码或访问控制。

## 8. 测试与验收

离线测试：

- 下载、保存、返回绝对路径；
- 同内容去重；
- 自定义文件名、同名不同内容加后缀、路径穿越字符清洗；
- HTML 响应拒绝；
- 私网 URL 拒绝且不发请求；
- `download: false` 时 `read_image` 仍存在；
- `allowUrl: false` 时拒绝；
- 默认 artifact 目录解析。

验收：

- 无视觉 key 也能下载并保存图片；
- 文件内容与响应字节一致；
- 不覆盖已有不同内容文件；
- 不访问内网；
- 不修改任何 `packages/core` 文件；
- `npm run typecheck` / `npm test` / `npm run build` 通过。

## 9. 已知限制

- 需要模型/用户先提供可访问的图片 URL；
- 不解析网页中的 `<img>`，也不做图片搜索；
- 不处理需要 Cookie/登录的图片；
- 不保存 SVG/AVIF/HEIC；
- 不做缩略图、格式转换、EXIF 清理；
- TUI 只显示路径，不内联显示图片。

## 10. 实现记录

2026-12-07：在 `@coridis/tool-vision` 增加 `src/download.ts` 与 `download_image` 工具，
复用现有图片 URL 安全加载器；`standard.yml` 打开 `download: true`；新增离线测试。
未修改任何 `packages/core` 文件。
