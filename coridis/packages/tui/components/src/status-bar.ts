/**
 * One-line footer: a blue manual-mode badge and shortcut hints on the left,
 * updater/working status on the right. It is the only place that carries the
 * blue accent from the reference screenshot.
 *
 * @module @coridis/tui-components/status-bar
 */

import { makeCell, stringWidth, truncate } from '@coridis/tui-render'
import type { CellBuffer, Rect } from '@coridis/tui-render'
import { theme } from '@coridis/tui-theme'
import { paint } from './style.ts'

/** Status bar data. */
export interface StatusBarProps {
  /** Mode label without the trailing "on". Defaults to `manual mode`. */
  readonly mode?: string
  /** Shortcut hints after the mode. */
  readonly hints?: string
  /** Right-aligned status text. Defaults to the updater label. */
  readonly right?: string
  readonly running?: boolean
  readonly unicode?: boolean
}

/** Draw the status bar into `area`. */
export function drawStatusBar(buffer: CellBuffer, area: Rect, props: StatusBarProps = {}): void {
  if (area.width < 2 || area.height < 1) return
  const unicode = props.unicode ?? true
  buffer.fill(area, makeCell(' ', paint(undefined, theme.bgBase)))

  const badge = unicode ? '▐M▌' : '[M]'
  const badgeX = area.x + 1
  buffer.write(badgeX, area.y, badge, paint(theme.accentBadgeText, theme.bgBadge, { bold: true }))

  const textX = badgeX + stringWidth(badge) + 1
  const right = props.right ?? (props.running === true ? 'Working…' : 'Auto-updating...')
  const rightStyle = paint(
    props.running === true ? theme.accentText : theme.textMuted,
    theme.bgBase,
  )
  const rightWidth = stringWidth(right)
  const rightX = Math.max(textX, area.x + area.width - 1 - rightWidth)
  buffer.writeClipped(rightX, area.y, Math.max(0, area.x + area.width - 1 - rightX), right, rightStyle)

  const available = Math.max(0, rightX - textX - 1)
  const mode = `${props.mode ?? 'manual mode'} on · `
  const modeWidth = Math.min(available, stringWidth(mode))
  buffer.writeClipped(textX, area.y, modeWidth, mode,
    paint(theme.textSecondary, theme.bgBase))

  const hints = props.hints ?? '? for shortcuts · ← for agents'
  const hintsWidth = Math.max(0, available - modeWidth)
  buffer.writeClipped(textX + modeWidth, area.y, hintsWidth, truncate(hints, hintsWidth),
    paint(theme.textMuted, theme.bgBase))
}
