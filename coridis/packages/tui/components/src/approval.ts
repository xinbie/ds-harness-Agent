/**
 * Approval prompt. It must be an explicit choice; the default option is
 * highlighted and every dangerous action carries its target text.
 *
 * @module @coridis/tui-components/approval
 */

import { makeCell, truncate } from '@coridis/tui-render'
import type { CellBuffer, Rect } from '@coridis/tui-render'
import { theme } from '@coridis/tui-theme'
import { paint } from './style.ts'

/** One selectable option. */
export interface ApprovalOption {
  readonly label: string
  readonly description?: string
}

/** Approval prompt data. */
export interface ApprovalProps {
  readonly title: string
  readonly detail?: string
  readonly options: readonly ApprovalOption[]
  readonly selected?: number
}

/** Draw an approval box into `area`. */
export function drawApproval(buffer: CellBuffer, area: Rect, props: ApprovalProps): void {
  if (area.width < 8 || area.height < 3) return
  buffer.fill(area, makeCell(' ', paint(theme.textPrimary, theme.bgCard)))
  buffer.write(area.x, area.y, `┌${'─'.repeat(area.width - 2)}┐`, paint(theme.warning, theme.bgCard))
  buffer.write(area.x, area.y + area.height - 1, `└${'─'.repeat(area.width - 2)}┘`,
    paint(theme.warning, theme.bgCard))
  buffer.writeClipped(area.x + 2, area.y + 1, area.width - 4, props.title,
    paint(theme.warning, theme.bgCard, { bold: true }))

  let y = area.y + 2
  if (props.detail !== undefined && y < area.y + area.height - 1) {
    buffer.writeClipped(area.x + 2, y, area.width - 4, props.detail, paint(theme.textMuted, theme.bgCard))
    y++
  }

  for (const [index, option] of props.options.entries()) {
    if (y >= area.y + area.height - 1) break
    const selected = index === (props.selected ?? 0)
    const label = `[${index + 1}] ${option.label}`
    if (selected) {
      buffer.fill({ x: area.x + 2, y, width: area.width - 4, height: 1 },
        makeCell(' ', paint(theme.textPrimary, theme.bgSelected)))
    }
    buffer.writeClipped(area.x + 2, y, area.width - 4, truncate(label, area.width - 4),
      paint(selected ? theme.textPrimary : theme.textSecondary, selected ? theme.bgSelected : theme.bgCard))
    if (option.description !== undefined && y + 1 < area.y + area.height - 1) {
      buffer.writeClipped(area.x + 6, y + 1, area.width - 8, option.description,
        paint(theme.textMuted, theme.bgCard))
      y++
    }
    y++
  }
}
