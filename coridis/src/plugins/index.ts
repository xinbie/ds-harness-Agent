/**
 * Plugin entrypoints introduced under `src/plugins`.
 *
 * - `agentAttachment` mounts `ctx.agents` and the loop driver.
 * - `deepseekProvider` registers the agent's model supplier on `ctx.llm`.
 * - `webSearch` registers the DeepSeek Search provider on `ctx.web`.
 * - `webFetch` registers the DeepSeek Fetch provider on `ctx.web`.
 *
 * @module plugins
 */

export * as agentAttachment from './agent/attachment.ts'
export * as deepseekProvider from './providers/deepseek.ts'
export * as webSearch from './web-search/index.ts'
export * as webFetch from './web-fetch/index.ts'