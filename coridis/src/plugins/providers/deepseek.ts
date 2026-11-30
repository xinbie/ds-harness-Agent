/**
 * DeepSeek model provider for the attached agent.
 *
 * The wire adapter itself stays in `@coridis/llm-deepseek`; this module is the
 * plugin entry under `src/plugins/providers`, so the agent's supplier is
 * declared in one place and can be mounted next to the attachment.
 *
 * @module plugins/providers/deepseek
 */

import type { Context } from '@deepseek-ai/cordis'
import * as deepseek from '@coridis/llm-deepseek'

/** Cordis plugin name used by loader diagnostics. */
export const name = 'provider-deepseek'

/** The seam this provider registers into. */
export const inject = ['llm']

/** DeepSeek provider configuration, re-exported from the adapter. */
export type Config = deepseek.Config

/** Register the DeepSeek chat-completions adapter on `ctx.llm`. */
export async function apply(ctx: Context, config: Config = {}): Promise<void> {
  await ctx.plugin(deepseek, config)
}
