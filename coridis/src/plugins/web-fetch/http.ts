/**
 * Web fetch provider entry under `src/plugins`. A composition wrapper only:
 * `@coridis/web-fetch-http` owns the wire format, HTTP, retries, and errors; this module is
 * the manual-host mount point.
 *
 * @module plugins/web-fetch/http
 */

import type { Context } from '@deepseek-ai/cordis'
import * as plugin from '@coridis/web-fetch-http'

/** Cordis plugin name used by loader diagnostics. */
export const name = 'web-fetch-http'

/** The seam this plugin registers into. */
export const inject = ['web']

/** Provider configuration, re-exported from the package. */
export type Config = plugin.Config

/** Register the plain HTTP fetch provider on `ctx.web`. */
export async function apply(ctx: Context, config: Config = {}): Promise<void> {
  await ctx.plugin(plugin, config)
}
