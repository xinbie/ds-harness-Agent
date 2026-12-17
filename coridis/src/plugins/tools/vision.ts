/**
 * Vision tool entry under `src/plugins`. A composition wrapper only:
 * `@coridis/tool-vision` owns image loading, validation, provider HTTP, and
 * retries; this module is the manual-host mount point.
 *
 * @module plugins/tools/vision
 */

import type { Context } from '@deepseek-ai/cordis'
import * as plugin from '@coridis/tool-vision'

/** Cordis plugin name used by loader diagnostics. */
export const name = 'tool-vision'

/** The seam this plugin registers into. */
export const inject = ['tools', 'systemPrompt']

/** Tool configuration, re-exported from the package. */
export type Config = plugin.Config

/** Register the `read_image` tool on `ctx.tools`. */
export async function apply(ctx: Context, config: Config = {}): Promise<void> {
  await ctx.plugin(plugin, config)
}
