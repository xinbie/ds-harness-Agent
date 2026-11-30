/**
 * The empty-session hero: brand glyph, title, badge, and mode chips.
 *
 * @module @coridis/tui-components/hero
 */

import { stringWidth, truncate } from '@coridis/tui-render'
import type { CellBuffer, Rect } from '@coridis/tui-render'
import { theme } from '@coridis/tui-theme'
import { drawChip } from './chips.ts'
import { icon } from './icons.ts'
import { paint } from './style.ts'

/** Hero content. */
export interface HeroProps {
  readonly title: string
  readonly badge?: string
  readonly modes?: readonly string[]
  readonly selectedMode?: number
  readonly unicode?: boolean
}

/** Draw the hero centered inside `area`. */
export function drawHero(buffer: CellBuffer, area: Rect, props: HeroProps): void {
  if (area.width < 8 || area.height < 1) return
  const unicode = props.unicode ?? true
  const contentWidth = Math.min(area.width, 100)
  const left = area.x + Math.floor((area.width - contentWidth) / 2)
  const titleRow = area.y + Math.max(0, Math.floor(area.height / 2) - 2)
  const glyph = `${icon('brand', unicode)} `
  const title = truncate(props.title, Math.max(1, contentWidth - stringWidth(glyph) - 12))
  const titleText = `${glyph}${title}`
  const chipWidth = props.badge === undefined ? 0 : stringWidth(props.badge) + 4
  const total = stringWidth(titleText) + (chipWidth === 0 ? 0 : chipWidth + 2)
  let x = left + Math.max(0, Math.floor((contentWidth - total) / 2))

  buffer.write(x, titleRow, titleText, paint(theme.textPrimary, undefined, { bold: true }))
  x += stringWidth(titleText) + 2
  if (props.badge !== undefined) {
    drawChip(buffer, x, titleRow, Math.max(0, left + contentWidth - x), {
      label: props.badge,
      tone: 'accent',
      unicode,
    })
  }

  const modes = props.modes ?? []
  if (modes.length > 0 && titleRow + 2 < area.y + area.height) {
    let chipX = left + 2
    for (const [index, mode] of modes.entries()) {
      chipX = drawChip(buffer, chipX, titleRow + 2, Math.max(0, left + contentWidth - chipX), {
        label: mode,
        icon: index === (props.selectedMode ?? 0) ? 'chevron' : 'shield',
        selected: index === (props.selectedMode ?? 0),
        unicode,
      })
    }
  }
}
