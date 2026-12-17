/**
 * Local OCR tool entry under `src/plugins`. A composition wrapper only:
 * `@coridis/tool-ocr` owns path checks, PDF rendering, and Tesseract
 * execution; this module is the manual-host mount point.
 *
 * @module plugins/tools/ocr
 */

import type { Context } from '@deepseek-ai/cordis'
import * as plugin from '@coridis/tool-ocr'

/** Cordis plugin name used by loader diagnostics. */
export const name = 'tool-ocr'

/** The seam this plugin registers into. */
export const inject = ['tools', 'systemPrompt']

/** Tool configuration, re-exported from the package. */
export type Config = plugin.Config

/** Register the `ocr` tool on `ctx.tools`. */
export async function apply(ctx: Context, config: Config = {}): Promise<void> {
  await ctx.plugin(plugin, config)
}
