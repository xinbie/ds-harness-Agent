# src/plugins

Composition entrypoints for the agent introduced at this path.

```text
src/plugins/
├── agent/
│   └── attachment.ts   # mounts ctx.agents + the loop driver
├── providers/
│   └── deepseek.ts     # registers the agent's model supplier on ctx.llm
├── web-search/
│   └── index.ts        # registers DeepSeek Search on ctx.web
├── web-fetch/
│   └── index.ts        # registers DeepSeek Fetch on ctx.web
└── index.ts            # single import point for all plugins
```

## Roles

| Plugin | Name | Injects | Contribution |
|---|---|---|---|
| `agent/attachment.ts` | `agent-attachment` | `sessions`, `llm`, `tools`, `systemPrompt` | mounts `AgentRegistry` and `@coridis/agent-loop` as child fibers |
| `providers/deepseek.ts` | `provider-deepseek` | `llm` | mounts the `@coridis/llm-deepseek` adapter |
| `web-search/index.ts` | `web-search` | `web` | mounts `@coridis/web-search-deepseek` |
| `web-fetch/index.ts` | `web-fetch` | `web` | mounts `@coridis/web-fetch-deepseek` |

The attachment does not reimplement anything: `@coridis/agent` defines
`ctx.agents`, `@coridis/agent-loop` provides the factory, and
`@coridis/llm-deepseek` owns the DeepSeek wire format. The web entries follow
the same shape: `@coridis/web-search-deepseek` and
`@coridis/web-fetch-deepseek` own their wire formats, HTTP, retries, and
errors; these files only declare where the providers are attached.

## Usage

```ts
import { Context } from '@deepseek-ai/cordis'
import * as attachment from './src/plugins/agent/attachment.ts'
import * as deepseek from './src/plugins/providers/deepseek.ts'
import * as webSearch from './src/plugins/web-search/index.ts'
import * as webFetch from './src/plugins/web-fetch/index.ts'

const ctx = new Context()

// The attachment only loads once these services exist; mount their providers
// first (session store, llm service, tools, system prompt).
await ctx.plugin(attachment, { model: 'deepseek-chat', maxSteps: 24 })
await ctx.plugin(deepseek, { model: 'deepseek-chat', apiKeyEnv: 'DEEPSEEK_API_KEY' })

// Web providers register into ctx.web; mount the web seam before them.
await ctx.plugin(webSearch, { apiKeyEnv: 'DEEPSEEK_API_KEY' })
await ctx.plugin(webFetch, { apiKeyEnv: 'DEEPSEEK_API_KEY' })

const handle = await ctx.agents.create({})
handle.agent.followup('hello')
await handle.agent.whenIdle()
await handle.dispose()
```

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
directory is the canonical mount path for the `web_search`/`web_fetch`
providers; `src/plugins/web-search` and `src/plugins/web-fetch` are the
manual-host mirrors of that composition.