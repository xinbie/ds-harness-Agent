/**
 * Attaches the agent registry and its loop driver to a Cordis context.
 *
 * This is a composition plugin, not a new seam: `@coridis/agent` owns the
 * `ctx.agents` definition and `@coridis/agent-loop` implements the factory.
 * Both are mounted as child fibers, so unloading this plugin unwinds them.
 *
 * @module plugins/agent/attachment
 */

import type { Context } from '@deepseek-ai/cordis'
import { AgentRegistry } from '@coridis/agent'
import * as agentLoop from '@coridis/agent-loop'

/** Cordis plugin name used by loader diagnostics. */
export const name = 'agent-attachment'

/** Services that must exist before the agent can be attached. */
export const inject = ['sessions', 'llm', 'tools', 'systemPrompt']

/** Attachment configuration forwarded to the loop driver. */
export interface Config {
  /** Model id requested from `ctx.llm`. Defaults to `deepseek-chat`. */
  readonly model?: string
  /** Hard cap on steps inside one turn. Defaults to 24. */
  readonly maxSteps?: number
  /** Maximum tool calls executed concurrently in one step. Defaults to 4. */
  readonly maxParallelToolCalls?: number
}

/**
 * Mount `ctx.agents` and the loop driver behind it.
 *
 * The caller still owns creation: `ctx.agents.create()` returns an
 * `AgentHandle`, and disposing that handle removes the live agent.
 */
export async function apply(ctx: Context, config: Config = {}): Promise<void> {
  await ctx.plugin(AgentRegistry)
  await ctx.plugin(agentLoop, config)
}
