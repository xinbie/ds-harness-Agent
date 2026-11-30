/**
 * A single red line at the bottom of the transcript area. Errors are terminal
 * state, not transcript entries, so the next render can clear them cleanly.
 *
 * @module @coridis/tui-app/views/error-line
 */

import { icon, paint } from '@coridis/tui-components'
import { makeCell, rect } from '@coridis/tui-render'
import type { CellBuffer, Rect } from '@coridis/tui-render'
import { theme } from '@coridis/tui-theme'

/** Draw `message` on the last row of `area`. */
export function drawErrorLine(
  buffer: CellBuffer,
  area: Rect,
  message: string,
  unicode: boolean,
): void {
  if (area.width < 2 || area.height < 1) return
  const y = area.y + area.height - 1
  buffer.fill(rect(area.x, y, area.width, 1), makeCell(' ', paint(undefined, theme.bgBase)))
  buffer.writeClipped(area.x + 2, y, Math.max(0, area.width - 4),
    `${icon('cross', unicode)} ${message}`,
    paint(theme.danger, theme.bgBase))
}
