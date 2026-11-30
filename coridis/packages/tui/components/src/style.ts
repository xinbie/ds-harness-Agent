/**
 * Convert palette tokens into logical cell styles. Components never carry hex
 * values directly.
 *
 * @module @coridis/tui-components/style
 */

import type { Style, ThemeToken } from '@coridis/tui-theme'

/** Build a style from optional foreground/background tokens. */
export function paint(
  fg?: ThemeToken,
  bg?: ThemeToken,
  extra: Style = {},
): Style {
  return {
    ...extra,
    ...(fg === undefined ? {} : { fg: fg.rgb }),
    ...(bg === undefined ? {} : { bg: bg.rgb }),
  }
}
