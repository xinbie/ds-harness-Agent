# Module graph

Arrows point from consumer to the package it imports. Every internal import is an `"*"`
dependency (linked by the npm workspace) and a matching tsconfig project reference.

```mermaid
graph TD
  cli[apps/cli] --> appboot[boot/app-boot]
  cli --> base[bundle/base]
  cli --> headless[bundle/headless]

  headless --> agent[core/agent]
  headless --> agentloop[core/agent-loop]
  headless --> llm[llm/llm]
  headless --> session[core/session]
  headless --> fs[fs/fs]

  agentloop --> agent
  agentloop --> session
  agentloop --> tools[core/tools]
  agentloop --> prompt[core/system-prompt]
  agentloop --> llm
  agentloop --> scope[core/scope]

  agent --> scope
  agent --> session
  agent --> tools
  agent --> llm
  agent --> prompt

  tools --> scope
  tools --> session
  tools --> prompt
  tools --> llm

  prompt --> llm
  prompt --> scope

  toolfs[fs/tool-fs] --> tools
  toolfs --> fs
  toolfs --> prompt
  toolfs --> scope
  fslocal[fs/fs-local] --> fs

  toolweb[web/tool-web] --> tools
  toolweb --> web[web/web]
  toolweb --> prompt
  toolweb --> scope
  searchdeepseek[web/web-search-deepseek] --> web
  search[web/web-search-tavily] --> web
  searchserper[web/web-search-serper] --> web
  searchmulti[web/web-search-multi] --> web
  searchpolicy[web/web-search-policy] --> web
  fetch[web/web-fetch-http] --> web
  fetchdeepseek[web/web-fetch-deepseek] --> web
  fetchtavily[web/web-fetch-tavily] --> web
  fetchfirecrawl[web/web-fetch-firecrawl] --> web
  fetchmulti[web/web-fetch-multi] --> web
  fetchpolicy[web/web-fetch-policy] --> web

  llmdeepseek[llm/llm-deepseek] --> llm
```

## Layering rules

- `core/*` never imports a provider or a tool package.
- `llm/llm`, `fs/fs`, and `web/web` are definitions: they import only `cordis` (plus
  `schemastery` where they export a `Config` schema) and `core/scope`.
- Provider packages import their definition only.
- `tool-*` packages import definitions and `core/tools`, never a provider.
- Bundles are composition-only: their source carries no runtime API.
- Presets are composition-only YAML: they add no compile-time edges.
- `apps/cli` and `apps/tui` know about profiles, bundles, and presets.

## Bundles and presets

`@coridis/base` mounts the shared rows, including `read`, the web seam, and the HTTP fetch
provider. `@coridis/headless` and `@coridis/tui` mount their runners and override `system-prompt`
config. No bundle imports the packages it mounts; composition happens through
`cordis.patch.yml` `name` fields resolved at boot.

A preset (`presets/<id>.yml`) is applied after the bundles and before user patch files. It
mounts optional rows such as `@coridis/web-search-deepseek` and `@coridis/tool-web`; therefore
`web_search` and `web_fetch` exist only when the selected preset includes them.
`web-search-policy` and `web-fetch-policy` additionally route through the seam at
runtime (`searchWith` / `fetchWith`) and persist statistics to `.dsh/`; the
`-multi` providers fan out the same way. All four are composition layers, not
import edges to another provider.
