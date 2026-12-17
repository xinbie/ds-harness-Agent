/**
 * Web tool entry under `src/plugins`. A composition wrapper only:
 * `@coridis/tool-web` owns schemas, validation, and presentation; this module is the
 * manual-host mount point.
 *
 * @module plugins/tools/web
 */

import type { Context } from '@deepseek-ai/cordis'
import * as plugin from '@coridis/tool-web'

/** Cordis plugin name used by loader diagnostics. */
export const name = 'tool-web'

/** The seam this plugin registers into. */
export const inject = ['tools', 'web', 'systemPrompt']

/** Tool configuration, re-exported from the package. */
export type Config = plugin.Config

/** Register the web tools on `ctx.tools`. */
export async function apply(ctx: Context, config: Config = {}): Promise<void> {
  await ctx.plugin(plugin, config)
}
