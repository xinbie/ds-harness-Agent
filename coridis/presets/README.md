# Presets

A preset is a list of plugin rows plus optional row updates, mounted after the
profile's bundles and before user patch files. It decides which optional tools
an agent receives; it is not a bundle and does not use `cordis.patch.yml`.

```text
presets/
├── standard.yml   # both search + both fetch providers, web_search/web_fetch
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
- fetch `policy`（默认）→ 按 URL 类别（学术/新闻/技术/通用）与历史质量动态挑选提取器；
  memory 存在 `${CORIDIS_DATA_DIR}/fetch-policy.json`（`dsh` 指向 `<repo>/.dsh`）
- fetch `multi` → 同一 URL 并行抓取，保留信息量最大的成功结果
- fetch `deepseek` → `DEEPSEEK_API_KEY` (official `/v1/tools/fetch`)
- fetch `http` → no key (plain HTTP, `@coridis/web-fetch-http`)
- fetch `tavily` → `TAVILY_API_KEY` (Tavily Extract, `@coridis/web-fetch-tavily`)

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

Plugin names resolve from the app that boots the profile. The shipped apps
depend on `@coridis/tool-web`, `@coridis/web-search-deepseek`,
`@coridis/web-search-tavily`, `@coridis/web-search-serper`,
`@coridis/web-search-multi`, `@coridis/web-fetch-deepseek`, and
`@coridis/web-fetch-tavily` so these rows work without a bundle patch.
