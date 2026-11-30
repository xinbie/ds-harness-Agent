/**
 * Web fetch provider entry under `src/plugins`. A composition wrapper only:
 * `@coridis/web-fetch-deepseek` owns the wire format, HTTP, retries, and
 * errors; this module is the manual-host mount point.
 *
 * @module plugins/web-fetch
 */

import type { Context } from '@deepseek-ai/cordis'
import * as webFetchDeepseek from '@coridis/web-fetch-deepseek'

/** Cordis plugin name used by loader diagnostics. */
export const name = 'web-fetch'

/** The seam this provider registers into. */
export const inject = ['web']

/** DeepSeek fetch provider configuration, re-exported from the adapter. */
export type Config = webFetchDeepseek.Config

/** Register the DeepSeek Fetch provider on `ctx.web`. */
export async function apply(ctx: Context, config: Config = {}): Promise<void> {
  await ctx.plugin(webFetchDeepseek, config)
}