# Presets

A preset is a list of plugin rows plus optional row updates, mounted after the
profile's bundles and before user patch files. It decides which optional tools
an agent receives; it is not a bundle and does not use `cordis.patch.yml`.

**This file is the plugin registry.** `apps/cli` and `apps/tui` do not import
optional plugins and no longer declare them as dependencies. Adding a plugin is
"new workspace package + one row here"; the boot resolver finds it through the
workspace's hoisted `node_modules` (external npm plugins: install them at the
repository root). No app code or app manifest changes are required.

```text
presets/
├── standard.yml   # search/fetch providers + web_search/web_fetch/ocr/read_image
├── minimal.yml    # no web tools
└── tavily.yml     # Tavily-only variant (fetch stays http)
```

## Usage

`coridis` and `coridis-tui` select `standard` by default:

```sh
./dsh                              # standard preset, selected backends
./dsh --preset minimal             # read only, no web tools
./dsh --preset tavily              # Tavily-only preset
npm run coridis -- --preset minimal "summarize README.md"
```

## Switch standard's web backends

`standard.yml` mounts all providers, then selects the active one per
capability with update rows:

```yaml
updates:
  - id: web
    config:
      searchProvider: policy  # policy | multi | deepseek | tavily | serper
      fetchProvider: policy   # policy | multi | deepseek | http | tavily
```

Edit only the value you want to change; all providers stay registered and
`ctx.web` routes each tool to the selected one. Keep the corresponding key
available:

- search `policy`（默认）→ 按查询类别（学术/新闻/技术/通用）与历史质量动态挑选一个后端；
  memory 存在 `${CORIDIS_DATA_DIR}/search-policy.json`（`dsh` 指向 `<repo>/.dsh`，已 gitignore）
- search `multi` → 同时并发打 `backends`（默认 deepseek+tavily+serper），合并去重；
  单个后端失败可容忍（`tolerateFailures: true`），需要三把 key 才最完整
- search `deepseek` → `DEEPSEEK_API_KEY`
- search `tavily` → `TAVILY_API_KEY`
- search `serper` → `SERPER_API_KEY`
- fetch `policy`（默认）→ 按 URL 类别与历史质量动态挑选提取器，失败时自动换下一个候选
  （`fallbacks: 1`）；命中 `preferred` 站点规则（B 站/抖音 → firecrawl）时直接选 firecrawl，
  任意页面失败或返回反爬壳页时按 `escalateTo: firecrawl` 兜底升级；
  memory 存在 `${CORIDIS_DATA_DIR}/fetch-policy.json`（`dsh` 指向 `<repo>/.dsh`）
- fetch `multi` → 同一 URL 并行抓取，保留信息量最大的成功结果
- fetch `deepseek` → `DEEPSEEK_API_KEY` (official `/v1/tools/fetch`)
- fetch `http` → no key (plain HTTP, `@coridis/web-fetch-http`)
- fetch `tavily` → `TAVILY_API_KEY` (Tavily Extract, `@coridis/web-fetch-tavily`)
- fetch `firecrawl` → `FIRECRAWL_API_KEY` (Firecrawl scrape). 每个页面消耗 Firecrawl credits，
  默认不进入 multi/policy 候选；需要时把 `fetchProvider` 设为 `firecrawl`，或手动加入
  `web-fetch-policy.candidates`
- vision `read_image` → 默认 `OPENAI_API_KEY` + `gpt-4o`。切换厂商改 `standard.yml` 的
  `tool-vision` 行（`provider: anthropic | gemini`，并匹配 `apiKeyEnv`）；详见
  [docs/vision-tool.md](../docs/vision-tool.md)
- image `download_image` → 不需要 key；把 http(s) 图片保存到
  `${CORIDIS_DATA_DIR}/artifacts` 并返回本地路径，详见
  [docs/image-download-tool.md](../docs/image-download-tool.md)
- OCR `ocr` → 不需要 key；依赖系统 `tesseract-ocr`、`tesseract-ocr-chi-sim`、`poppler-utils`，
  对本地图片/PDF 做文字提取，详见 [docs/ocr-tool.md](../docs/ocr-tool.md)

`CORIDIS_PRESET_DIR` overrides the `presets/` directory. The file name must
match the preset `id` (`standard.yml` declares `id: standard`).

## Adding a preset

```yaml
id: my-preset
name: My preset
description: Optional human-readable description.
plugins:
  - id: web-search-deepseek
    name: '@coridis/web-search-deepseek'
    config:
      apiKeyEnv: DEEPSEEK_API_KEY
  - id: tool-web
    name: '@coridis/tool-web'
    config:
      search: true
      fetch: false
updates:
  - id: web
    config:
      searchProvider: deepseek
      fetchProvider: http
```

Plugin names resolve from the app that boots the profile. The apps do not
declare optional plugins; the workspace install links every package into the
root `node_modules`, so preset rows resolve through that hoisted tree. External
plugins can be installed at the repository root.
