/**
 * Diff rows. Add/remove colors are the only place semantic green/red appears
 * in normal conversation.
 *
 * @module @coridis/tui-components/diff
 */

import { padStartTo } from '@coridis/tui-render'
import type { CellBuffer, Rect } from '@coridis/tui-render'
import { theme } from '@coridis/tui-theme'
import { paint } from './style.ts'

/** One diff row. */
export interface DiffLine {
  readonly kind: 'add' | 'remove' | 'context'
  readonly text: string
  readonly oldLine?: number
  readonly newLine?: number
}

/** Draw diff rows into `area`. */
export function drawDiff(buffer: CellBuffer, area: Rect, lines: readonly DiffLine[]): void {
  const markerWidth = 3
  for (const [index, line] of lines.slice(0, area.height).entries()) {
    const marker = line.kind === 'add' ? '+' : line.kind === 'remove' ? '-' : ' '
    const number = line.newLine ?? line.oldLine
    const gutter = number === undefined ? '' : padStartTo(String(number), 4)
    const style = line.kind === 'add'
      ? paint(theme.success)
      : line.kind === 'remove'
        ? paint(theme.danger)
        : paint(theme.textMuted)
    const y = area.y + index
    buffer.writeClipped(area.x, y, 4, gutter, paint(theme.textFaint))
    buffer.write(area.x + 5, y, marker, style)
    buffer.writeClipped(area.x + 6, y, Math.max(0, area.width - markerWidth - 3), line.text, style)
  }
}
