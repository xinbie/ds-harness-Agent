/**
 * Plugin entrypoints introduced under `src/plugins`.
 *
 * - `agentAttachment` mounts `ctx.agents` and the loop driver.
 * - `deepseekProvider`, `openaiProvider`, `anthropicProvider`, and
 *   `geminiProvider` register model adapters on `ctx.llm`.
 * - `webSearchDeepseek`, `webSearchTavily`, `webSearchSerper`,
 *   `webSearchMulti`, and `webSearchPolicy` register search providers or the
 *   routing policy on `ctx.web`.
 * - `webFetchDeepseek`, `webFetchTavily`, `webFetchFirecrawl`,
 *   `webFetchHttp`, `webFetchMulti`, and `webFetchPolicy` register fetch
 *   providers or the routing policy on `ctx.web`.
 * - `webTools` registers the `web_search`/`web_fetch` tools on `ctx.tools`.
 * - `ocrTool` registers the local `ocr` tool on `ctx.tools`.
 * - `visionTool` registers the `read_image` tool on `ctx.tools`.
 *
 * These are composition wrappers only. Each package owns its wire format and
 * behavior; see `src/plugins/README.md`.
 *
 * @module plugins
 */

export * as agentAttachment from './agent/attachment.ts'

export * as deepseekProvider from './providers/deepseek.ts'
export * as openaiProvider from './providers/openai.ts'
export * as anthropicProvider from './providers/anthropic.ts'
export * as geminiProvider from './providers/gemini.ts'

export * as webSearchDeepseek from './web-search/index.ts'
export * as webSearchTavily from './web-search/tavily.ts'
export * as webSearchSerper from './web-search/serper.ts'
export * as webSearchMulti from './web-search/multi.ts'
export * as webSearchPolicy from './web-search/policy.ts'

export * as webFetchDeepseek from './web-fetch/index.ts'
export * as webFetchTavily from './web-fetch/tavily.ts'
export * as webFetchFirecrawl from './web-fetch/firecrawl.ts'
export * as webFetchHttp from './web-fetch/http.ts'
export * as webFetchMulti from './web-fetch/multi.ts'
export * as webFetchPolicy from './web-fetch/policy.ts'

export * as webTools from './tools/web.ts'
export * as ocrTool from './tools/ocr.ts'
export * as visionTool from './tools/vision.ts'
