/**
 * Inline chips: `[▸ bidding]`, `[⛨ Standard mode]`, `[Preview]`.
 *
 * @module @coridis/tui-components/chips
 */

import { stringWidth, truncate } from '@coridis/tui-render'
import type { CellBuffer } from '@coridis/tui-render'
import { theme } from '@coridis/tui-theme'
import { icon } from './icons.ts'
import type { IconName } from './icons.ts'
import { paint } from './style.ts'

/** Chip appearance. */
export interface ChipProps {
  readonly label: string
  readonly icon?: IconName
  readonly selected?: boolean
  readonly tone?: 'default' | 'accent' | 'warning'
  readonly unicode?: boolean
}

/** Draw a chip and return the column just after it. */
export function drawChip(
  buffer: CellBuffer,
  x: number,
  y: number,
  maxWidth: number,
  props: ChipProps,
): number {
  const unicode = props.unicode ?? true
  const glyph = props.icon === undefined ? '' : `${icon(props.icon, unicode)} `
  const text = `[${glyph}${props.label}]`
  const clipped = truncate(text, maxWidth)
  const fg = props.tone === 'accent'
    ? theme.accentBadgeText
    : props.tone === 'warning'
      ? theme.warning
      : theme.textSecondary
  const bg = props.tone === 'accent'
    ? theme.bgBadge
    : props.selected === true
      ? theme.bgSelected
      : undefined
  buffer.write(x, y, clipped, paint(fg, bg))
  return x + stringWidth(clipped) + 1
}
