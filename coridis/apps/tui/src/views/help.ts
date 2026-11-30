/**
 * Keyboard help overlay. It is intentionally a card over the current screen,
 * not a separate route, so context is never lost.
 *
 * @module @coridis/tui-app/views/help
 */

import { centerRect, makeCell } from '@coridis/tui-render'
import type { CellBuffer, Rect } from '@coridis/tui-render'
import { theme } from '@coridis/tui-theme'

const HELP_ROWS: readonly (readonly [string, string])[] = [
  ['Enter', 'submit'],
  ['Shift+Enter', 'newline'],
  ['?', 'shortcuts when the prompt is empty'],
  ['Ctrl+C', 'cancel turn / quit when idle'],
  ['Ctrl+L', 'clear transcript'],
  ['Wheel', 'scroll transcript'],
  ['Ctrl+G', 'toggle help'],
  ['Ctrl+D', 'quit'],
  ['Esc', 'close help'],
]

/** Draw the help card centered inside `area`. */
export function drawHelpOverlay(buffer: CellBuffer, area: Rect): void {
  if (area.width < 20 || area.height < 5) return
  const box = centerRect(area, Math.min(58, area.width - 2), Math.min(HELP_ROWS.length + 4, area.height - 2))
  buffer.fill(box, makeCell(' ', { bg: theme.bgCard.rgb, fg: theme.textPrimary.rgb }))
  for (let x = 0; x < box.width; x++) {
    buffer.set(box.x + x, box.y, makeCell('─', { fg: theme.borderStrong.rgb, bg: theme.bgCard.rgb }))
    buffer.set(box.x + x, box.y + box.height - 1, makeCell('─', { fg: theme.borderStrong.rgb, bg: theme.bgCard.rgb }))
  }
  for (let y = 1; y < box.height - 1; y++) {
    buffer.set(box.x, box.y + y, makeCell('│', { fg: theme.borderStrong.rgb, bg: theme.bgCard.rgb }))
    buffer.set(box.x + box.width - 1, box.y + y, makeCell('│', { fg: theme.borderStrong.rgb, bg: theme.bgCard.rgb }))
  }

  buffer.writeClipped(box.x + 2, box.y + 1, box.width - 4, 'Keys',
    { fg: theme.textPrimary.rgb, bg: theme.bgCard.rgb, bold: true })
  for (const [index, [keys, description]] of HELP_ROWS.entries()) {
    const y = box.y + 2 + index
    if (y >= box.y + box.height - 1) break
    buffer.writeClipped(box.x + 2, y, 16, keys,
      { fg: theme.brand.rgb, bg: theme.bgCard.rgb })
    buffer.writeClipped(box.x + 18, y, Math.max(0, box.width - 20), description,
      { fg: theme.textSecondary.rgb, bg: theme.bgCard.rgb })
  }
}
