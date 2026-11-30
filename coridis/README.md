# coridis

A minimal agent harness assembled from [Cordis](https://github.com/cordiverse/cordis) plugins.
It depends on the DeepSeek Harness vendored fork, `@deepseek-ai/cordis` 4.0.6-alpha.1, rather
than the upstream `cordis` package.
Its package tiering, capability seams, profile/bundle layering, and event vocabulary are modeled on
[DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) ("everything is a plugin").

> **Status: minimal working agent.** The implementation pass is complete: profiles compose and
> boot, an agent preset decides which optional tools are mounted, the agent loop drives turns
> and tool calls, and the shipped `headless` profile runs `coridis "<task>"` end to end against
> DeepSeek, DeepSeek Search, and the local filesystem. The `tui` profile adds an interactive
> terminal front end (`coridis-tui`).

## Scope

coridis is the smallest useful agent built on the seams in this repository:

- one model provider: DeepSeek (OpenAI-compatible chat completions)
- three model-facing tools in the `standard` preset: `web_search`, `web_fetch`, `read`
- two profiles: `headless` (one-shot CLI) and `tui` (interactive terminal)
- three presets: `standard` (selectable DeepSeek/Tavily search, DeepSeek/http fetch),
  `minimal` (no web tools), `tavily` (Tavily-only)
- two commands: `coridis "<task>"` and `coridis-tui`

## Architecture

A running coridis is a Cordis plugin tree, not a privileged core. Plugins contribute services
(`ctx.llm`, `ctx.tools`, `ctx.fs`, `ctx.web`, `ctx.agents`, ...), typed events, and reversible
effects to a shared context. A **profile** is an ordered list of **bundles**; a bundle is a
`cordis.patch.yml` layer that inserts plugin rows. A **preset** is a `presets/<id>.yml` list of
optional plugin rows applied after the bundles and before user patch files. Every row stays
replaceable by a later layer or by the user's own patch.

Model-facing capabilities are **seams**: a Service Definition owns the interface and `ctx.<key>`,
one or more Service Providers implement it, and consumers (usually tools) use it. Swapping a
provider changes the whole product without touching the agent loop.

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
                         ├─ web-search-multi   ── web (fans out to the three above)
                         ├─ web-search-policy  ── web (picks one backend per query)
                         ├─ web-fetch-deepseek ── web
                         ├─ web-fetch-tavily  ── web
                         ├─ web-fetch-multi   ── web (parallel extract, best result wins)
                         ├─ web-fetch-policy  ── web (picks one extractor per URL class)
                         ├─ tool-web           ── web / tools
                         ├─ update web.searchProvider = policy | multi | deepseek | tavily | serper
                         └─ update web.fetchProvider  = policy | multi | deepseek | http | tavily

apps/tui ──> app-boot ──> profile: base ──> tui (ctx.tuiRun) ──> terminal loop
```

Read [docs/architecture.md](docs/architecture.md) before changing packages.

## Repository layout

```text
coridis/
├── apps/cli/                     # @coridis/cli — the `coridis` bin
├── apps/tui/                     # @coridis/tui-app — the `coridis-tui` bin
├── packages/
│   ├── core/                     # loop, session, prompt, tools, agent, scope
│   │   ├── scope/                # @coridis/scope
│   │   ├── session/              # @coridis/session
│   │   ├── system-prompt/        # @coridis/system-prompt
│   │   ├── tools/                # @coridis/tools
│   │   ├── agent/                # @coridis/agent
│   │   └── agent-loop/           # @coridis/agent-loop
│   ├── llm/                      # @coridis/llm, @coridis/llm-deepseek
│   ├── fs/                       # @coridis/fs, @coridis/fs-local, @coridis/tool-fs
│   ├── web/                      # @coridis/web, providers, @coridis/tool-web
│   ├── boot/app-boot/            # @coridis/app-boot
│   ├── tui/                      # @coridis/tui-theme, -render, -components
│   └── bundle/                   # @coridis/base, @coridis/headless, @coridis/tui
├── profiles/headless/profile.yml # ordered bundle list for the shipped profile
├── profiles/tui/profile.yml      # interactive terminal profile
├── presets/                      # per-agent optional tool compositions
├── docs/                         # architecture, seams, lifecycle, cookbook, tui-style
├── tsconfig.base.json            # compiler options + workspace paths
├── tsconfig.host.json            # one aggregate program with project references
├── tsdown.config.ts              # workspace bundle build
└── vitest.config.ts
```

## Packages

| Package | Role | Owns / injects |
|---|---|---|
| `@coridis/scope` | library | scope keys, scoped dispatch |
| `@coridis/session` | Service Definition | `ctx.sessions` |
| `@coridis/system-prompt` | Service Definition | `ctx.systemPrompt` |
| `@coridis/tools` | Service Definition | `ctx.tools` |
| `@coridis/agent` | Service Definition | `ctx.agents` |
| `@coridis/agent-loop` | driver / AgentFactory | injects the core services |
| `@coridis/llm` | Service Definition | `ctx.llm` |
| `@coridis/llm-deepseek` | Service Provider | registers on `ctx.llm` |
| `@coridis/fs` | Service Definition | `ctx.fs` |
| `@coridis/fs-local` | Service Provider | registers on `ctx.fs` |
| `@coridis/tool-fs` | Consumer | registers `read` on `ctx.tools` |
| `@coridis/web` | Service Definition | `ctx.web` |
| `@coridis/web-search-deepseek` | Service Provider | registers on `ctx.web` (default, via preset) |
| `@coridis/web-search-tavily` | Service Provider | registers on `ctx.web` |
| `@coridis/web-search-serper` | Service Provider | registers on `ctx.web` |
| `@coridis/web-search-multi` | Service Provider (fan-out) | merges several backends via `ctx.web.searchWith` |
| `@coridis/web-search-policy` | Service Provider (routing) | chooses a backend per query class; memory in `.dsh/` |
| `@coridis/web-fetch-http` | Service Provider | registers on `ctx.web` (always mounted) |
| `@coridis/web-fetch-deepseek` | Service Provider | registers on `ctx.web` (default, via preset) |
| `@coridis/web-fetch-tavily` | Service Provider | registers on `ctx.web` |
| `@coridis/web-fetch-multi` | Service Provider (fan-out) | parallel extract, keeps the richest result |
| `@coridis/web-fetch-policy` | Service Provider (routing) | picks an extractor per URL class; memory in `.dsh/` |
| `@coridis/tool-web` | Consumer | registers `web_search`, `web_fetch` |
| `@coridis/app-boot` | boot | profile/bundle/preset composition |
| `@coridis/base` | bundle | first patch layer |
| `@coridis/headless` | bundle + runner | one-shot task mode |
| `@coridis/cli` | app | `coridis` executable |
| `@coridis/tui-theme` | library | color tokens, ANSI encoding |
| `@coridis/tui-render` | library | cell buffer, layout, input, frame diff |
| `@coridis/tui-components` | library | banner, prompt, transcript, footer |
| `@coridis/tui` | bundle + runner | interactive mode, `ctx.tuiRun` |
| `@coridis/tui-app` | app | `coridis-tui` executable |

## Design rules

1. **Everything is a plugin.** No package owns a privileged core; behavior is added by mounting.
2. **Registrations are effects.** Every `register`/`section`/`on` returns a disposer or is scoped to
   its plugin fiber, so unload unwinds cleanly.
3. **Depend on services, not packages.** Declare `inject = ['tools', 'web']`; import types, not
   concrete providers.
4. **Model-visible means logged.** Any input the model sees must be reconstructable from the
   Session log.
5. **Seams have three roles.** Changing a capability means designing Definition, Provider, and
   Consumer together.
6. **One package, one concern.** Provider packages never import each other; consumers never import
   a provider.

## Development

```sh
npm install
npm run typecheck
npm test
npm run build

export DEEPSEEK_API_KEY=...      # model + default DeepSeek Search
export TAVILY_API_KEY=...        # needed when standard selects tavily or --preset tavily
npm run coridis -- "Find the Cordis plugin docs and summarize the lifecycle"
```

Requires Node.js >= 20.19 and npm >= 10 (both bundled together). The repository is an npm
workspace: internal dependencies use `"*"`, which npm resolves to the sibling package.
`npm run coridis` runs the compiled CLI, so build once first (or use `npm run dev`, which builds
before running).

Useful invocations:

```sh
npm run coridis -- --help                              # usage and environment variables
npm run coridis -- --json "..."                        # newline-delimited Session events
npm run coridis -- --preset minimal "..."              # read only, no web tools
npm run coridis -- --preset tavily "..."               # Tavily-only preset
npm run coridis -- --patch ./local.patch.yml "..."     # apply a patch after the preset
npm run coridis -- --profile headless "..."            # select a profile from profiles/
./dsh                                                  # local toolchain + build + TUI (standard preset)
./dsh --preset minimal                                 # TUI without web tools
```

`./dsh` also exports `CORIDIS_DATA_DIR=<repo>/.dsh` for the routing memory
(`search-policy.json` and `fetch-policy.json`, gitignored, copy them with the project to keep
routing stats).

The CLI reads `DEEPSEEK_API_KEY` for the model and the DeepSeek web backends. `standard`
mounts three search providers plus the fan-out and routing layers, and three fetch providers
plus their fan-out and routing layers, then selects one per capability through `updates.web.config.searchProvider` / `fetchProvider` in
[`presets/standard.yml`](presets/standard.yml); edit those values to switch backends without
changing the command. `--preset tavily` is a Tavily-only alternative, and `--preset minimal`
mounts no web tools. Relative `read` paths resolve against the directory where the CLI runs.
`CORIDIS_PROFILE_DIR` and `CORIDIS_PRESET_DIR` override their directories.

## Tests

`npm test` runs Vitest against package sources (no build required). The suite covers scope
visibility, Session derivation, prompt assembly, the tool pipeline, adapter selection and wire
mapping, the full agent turn/tool cycle, filesystem confinement, web provider behavior, profile
and preset composition, CLI argument parsing, and a minimal LLM request plus `web_search` Agent
turn (`tests/cordis.spec.ts`).

## Documents

- [Product requirements (Chinese)](docs/product-requirements.md)
- [Architecture](docs/architecture.md)
- [Cordis primer](docs/cordis-primer.md)
- [Capability seams](docs/capability-seams.md)
- [Agent lifecycle](docs/agent-lifecycle.md)
- [Glossary](docs/glossary.md)
- [Module graph](docs/module-graph.md)
- [Development guide](docs/development.md)
- [Adding a package](docs/cookbook/adding-a-package.md)
- [Adding a tool](docs/cookbook/adding-a-tool.md)
- [High-concurrency continuous crawler tutorial (Chinese)](docs/cookbook/continuous-crawler.md)
- [web-search design: DeepSeek Search and multiple providers (Chinese)](docs/web-search-design.md)
- [web-search multi-backend and dynamic priority design (Chinese)](docs/web-search-backends-policy.md)
- [web-fetch multi-backend and dynamic routing design (Chinese)](docs/web-fetch-backends-policy.md)
- [Agent guide](AGENTS.md)

## License

MIT. See [LICENSE](LICENSE).
