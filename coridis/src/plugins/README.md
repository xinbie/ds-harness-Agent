# src/plugins

Composition entrypoints for the agent introduced at this path.

```text
src/plugins/
├── agent/
│   └── attachment.ts   # mounts ctx.agents + the loop driver
├── providers/
│   ├── deepseek.ts     # @coridis/llm-deepseek
│   ├── openai.ts       # @coridis/llm-openai
│   ├── anthropic.ts    # @coridis/llm-anthropic
│   └── gemini.ts       # @coridis/llm-gemini
├── web-search/
│   ├── index.ts        # @coridis/web-search-deepseek
│   ├── tavily.ts       # @coridis/web-search-tavily
│   ├── serper.ts       # @coridis/web-search-serper
│   ├── multi.ts        # @coridis/web-search-multi
│   └── policy.ts       # @coridis/web-search-policy
├── web-fetch/
│   ├── index.ts        # @coridis/web-fetch-deepseek
│   ├── tavily.ts       # @coridis/web-fetch-tavily
│   ├── firecrawl.ts    # @coridis/web-fetch-firecrawl
│   ├── http.ts         # @coridis/web-fetch-http
│   ├── multi.ts        # @coridis/web-fetch-multi
│   └── policy.ts       # @coridis/web-fetch-policy
├── tools/
│   ├── web.ts          # @coridis/tool-web
│   ├── ocr.ts          # @coridis/tool-ocr
│   └── vision.ts       # @coridis/tool-vision
└── index.ts            # single import point for all plugins
```

## Roles

| Plugin | Name | Injects | Contribution |
|---|---|---|---|
| `agent/attachment.ts` | `agent-attachment` | `sessions`, `llm`, `tools`, `systemPrompt` | mounts `AgentRegistry` and `@coridis/agent-loop` as child fibers |
| `providers/deepseek.ts` | `provider-deepseek` | `llm` | mounts the `@coridis/llm-deepseek` adapter |
| `providers/openai.ts` | `provider-openai` | `llm` | mounts the `@coridis/llm-openai` adapter |
| `providers/anthropic.ts` | `provider-anthropic` | `llm` | mounts the `@coridis/llm-anthropic` adapter |
| `providers/gemini.ts` | `provider-gemini` | `llm` | mounts the `@coridis/llm-gemini` adapter |
| `web-search/index.ts` | `web-search` | `web` | mounts `@coridis/web-search-deepseek` |
| `web-search/tavily.ts` | `web-search-tavily` | `web` | mounts `@coridis/web-search-tavily` |
| `web-search/serper.ts` | `web-search-serper` | `web` | mounts `@coridis/web-search-serper` |
| `web-search/multi.ts` | `web-search-multi` | `web` | mounts the fan-out/multi-search provider |
| `web-search/policy.ts` | `web-search-policy` | `web` | mounts the search routing policy |
| `web-fetch/index.ts` | `web-fetch` | `web` | mounts `@coridis/web-fetch-deepseek` |
| `web-fetch/tavily.ts` | `web-fetch-tavily` | `web` | mounts `@coridis/web-fetch-tavily` |
| `web-fetch/firecrawl.ts` | `web-fetch-firecrawl` | `web` | mounts `@coridis/web-fetch-firecrawl` |
| `web-fetch/http.ts` | `web-fetch-http` | `web` | mounts `@coridis/web-fetch-http` |
| `web-fetch/multi.ts` | `web-fetch-multi` | `web` | mounts the fan-out/multi-fetch provider |
| `web-fetch/policy.ts` | `web-fetch-policy` | `web` | mounts the fetch routing policy |
| `tools/web.ts` | `tool-web` | `tools`, `web`, `systemPrompt` | mounts `web_search` and `web_fetch` |
| `tools/ocr.ts` | `tool-ocr` | `tools`, `systemPrompt` | mounts local `ocr` |
| `tools/vision.ts` | `tool-vision` | `tools`, `systemPrompt` | mounts `read_image` |

Every wrapper follows the same shape: re-export the package's `Config`, declare
the seam in `inject`, and forward `ctx.plugin(package, config)` from `apply`.
None of them reimplement behavior. The package owns the wire format, HTTP,
retries, and errors; the wrapper only declares where the plugin is attached.

## Usage

```ts
import { Context } from '@deepseek-ai/cordis'
import * as attachment from './src/plugins/agent/attachment.ts'
import * as openai from './src/plugins/providers/openai.ts'
import * as webFetchFirecrawl from './src/plugins/web-fetch/firecrawl.ts'
import * as webFetchPolicy from './src/plugins/web-fetch/policy.ts'
import * as webTools from './src/plugins/tools/web.ts'

const ctx = new Context()

// The attachment only loads once these services exist; mount their providers
// first (session store, llm service, tools, system prompt).
await ctx.plugin(attachment, { model: 'gpt-4o', maxSteps: 24 })
await ctx.plugin(openai, { model: 'gpt-4o', apiKeyEnv: 'OPENAI_API_KEY' })

// Web providers register into ctx.web; mount the web seam before them.
await ctx.plugin(webFetchFirecrawl, { apiKeyEnv: 'FIRECRAWL_API_KEY' })
await ctx.plugin(webFetchPolicy, {
  candidates: ['deepseek', 'tavily', 'http'],
  escalateTo: 'firecrawl',
  preferred: [{ host: 'bilibili.com', provider: 'firecrawl' }],
})
await ctx.plugin(webTools, {})

const handle = await ctx.agents.create({})
handle.agent.followup('hello')
await handle.agent.whenIdle()
await handle.dispose()
```

## Adding a new plugin

Whenever a plugin package is integrated, add one wrapper here in the same
shape, export it from `index.ts`, and add a row to the table above.
`tests/plugin-registry.spec.ts` enforces the first two steps for every
`@coridis/llm-*`, `@coridis/web-search-*`, `@coridis/web-fetch-*`, and
`@coridis/tool-web` package.

## Teardown

`ctx.plugin()` registers each child fiber as an effect of this plugin's fiber.
Disposing the attachment fiber unwinds `AgentRegistry` and the loop driver;
disposing a provider fiber unregisters its adapter from `ctx.llm` or its
provider from `ctx.web`. No manual cleanup is required.

## Scope of this directory

`src/plugins` is a composition scaffold and is not listed in
`tsconfig.host.json` or the workspace build. If these plugins should become
shipped packages, move them to `packages/<domain>/<name>/` and register them
following [docs/cookbook/adding-a-package.md](../docs/cookbook/adding-a-package.md).

The shipped apps launch through profiles, bundles, and presets
(`presets/standard.yml`), not through these entries. The `presets/`
directory is the canonical mount path; `src/plugins` is the manual-host mirror
of that composition and exists so an embedder can mount the same plugin set
without the preset loader. Keeping the wrappers thin and configuration-only
prevents drift between the two mount paths.

`src/core/` is the verbatim reference copy of the upstream DeepSeek Harness
and is not built. Composition wrappers belong here in `src/plugins`, never
under `src/core`.
