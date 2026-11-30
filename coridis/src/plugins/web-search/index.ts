/**
 * Web search provider entry under `src/plugins`. A composition wrapper only:
 * `@coridis/web-search-deepseek` owns the wire format, HTTP, retries, and
 * errors; this module is the manual-host mount point.
 *
 * @module plugins/web-search
 */

import type { Context } from '@deepseek-ai/cordis'
import * as webSearchDeepseek from '@coridis/web-search-deepseek'

/** Cordis plugin name used by loader diagnostics. */
export const name = 'web-search'

/** The seam this provider registers into. */
export const inject = ['web']

/** DeepSeek search provider configuration, re-exported from the adapter. */
export type Config = webSearchDeepseek.Config

/** Register the DeepSeek Search provider on `ctx.web`. */
export async function apply(ctx: Context, config: Config = {}): Promise<void> {
  await ctx.plugin(webSearchDeepseek, config)
}