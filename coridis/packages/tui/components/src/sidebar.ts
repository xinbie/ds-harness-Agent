/**
 * Left navigation rail. It uses a background colour and a single right border
 * rather than a full box, matching the reference's quiet layering.
 *
 * @module @coridis/tui-components/sidebar
 */

import { makeCell, rect, stringWidth, truncate } from '@coridis/tui-render'
import type { CellBuffer, Rect } from '@coridis/tui-render'
import { theme } from '@coridis/tui-theme'
import { icon } from './icons.ts'
import { paint } from './style.ts'

/** Sidebar data. */
export interface SidebarProps {
  readonly title?: string
  readonly workspaces: readonly string[]
  readonly selected: number
  readonly unicode?: boolean
}

/** Draw the sidebar into `area`. */
export function drawSidebar(buffer: CellBuffer, area: Rect, props: SidebarProps): void {
  if (area.width < 4 || area.height < 4) return
  const unicode = props.unicode ?? true
  const width = area.width - 1

  buffer.fill(area, makeCell(' ', paint(undefined, theme.bgSidebar)))
  for (let y = 0; y < area.height; y++) {
    buffer.set(area.x + area.width - 1, y, makeCell('│', paint(theme.borderSubtle)))
  }

  const title = `${icon('brand', unicode)} ${props.title ?? 'coridis'}`
  buffer.writeClipped(area.x + 2, area.y + 1, width - 4, title,
    paint(theme.textPrimary, undefined, { bold: true }))
  buffer.write(area.x + width - 3, area.y + 1, icon('menu', unicode), paint(theme.textSecondary))

  const card = rect(area.x + 2, area.y + 3, Math.max(0, width - 4), 1)
  if (card.width > 0) {
    buffer.fill(card, makeCell(' ', paint(theme.textPrimary, theme.bgRaised)))
    const label = `${icon('plus', unicode)} New Session`
    const left = card.x + Math.max(0, Math.floor((card.width - stringWidth(label)) / 2))
    buffer.writeClipped(left, card.y, card.width, label, paint(theme.textPrimary, theme.bgRaised))
  }

  const headerY = area.y + 6
  if (headerY < area.y + area.height - 2) {
    buffer.writeClipped(area.x + 2, headerY, width - 4, 'WORKSPACES',
      paint(theme.textMuted, undefined, { bold: true }))
    buffer.write(area.x + width - 10, headerY, icon('search', unicode), paint(theme.textSecondary))
    buffer.write(area.x + width - 7, headerY, icon('filter', unicode), paint(theme.textSecondary))
    buffer.write(area.x + width - 4, headerY, icon('plus', unicode), paint(theme.textSecondary))
  }

  const available = Math.max(0, area.height - 10)
  let y = headerY + 1
  for (const [index, workspace] of props.workspaces.slice(0, available).entries()) {
    const selected = index === props.selected
    if (selected) {
      buffer.fill(rect(area.x, y, width, 1), makeCell(' ', paint(undefined, theme.bgSelected)))
      buffer.set(area.x, y, makeCell('▌', paint(theme.accent)))
    }
    const marker = icon(selected ? 'chevron' : 'folder', unicode)
    buffer.writeClipped(area.x + 2, y, Math.max(0, width - 4), `${marker} ${workspace}`,
      paint(selected ? theme.textPrimary : theme.textSecondary))
    y++
  }

  const settingsY = area.y + area.height - 2
  if (settingsY > y) {
    buffer.writeClipped(area.x + 2, settingsY, width - 4,
      `${icon('settings', unicode)} Settings`, paint(theme.textSecondary))
  }
}

/** Human-readable label for a truncated workspace, shared by tests. */
export function sidebarLabel(workspace: string, width: number): string {
  return truncate(workspace, Math.max(0, width))
}
