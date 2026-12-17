/**
 * OpenAI model provider entry under `src/plugins`. A composition wrapper only:
 * `@coridis/llm-openai` owns the wire format, HTTP, retries, and errors; this module is
 * the manual-host mount point.
 *
 * @module plugins/providers/openai
 */

import type { Context } from '@deepseek-ai/cordis'
import * as plugin from '@coridis/llm-openai'

/** Cordis plugin name used by loader diagnostics. */
export const name = 'provider-openai'

/** The seam this plugin registers into. */
export const inject = ['llm']

/** Provider configuration, re-exported from the package. */
export type Config = plugin.Config

/** Register the OpenAI adapter on `ctx.llm`. */
export async function apply(ctx: Context, config: Config = {}): Promise<void> {
  await ctx.plugin(plugin, config)
}
