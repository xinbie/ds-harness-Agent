/**
 * Top product banner: a light-blue whale mark (ascii-art rendition of the
 * DeepSeek logo) beside version, model/effort, and workspace. The whale keeps
 * the wordmark's 23×8 footprint; its color band travels upward.
 *
 * @module @coridis/tui-components/banner
 */

import type { CellBuffer, Rect } from '@coridis/tui-render'
import { theme } from '@coridis/tui-theme'
import { paint } from './style.ts'

/**
 * Three light-blue shades. The band travels upward over the mark; text keeps
 * the normal palette.
 */
const PALETTE = [theme.markBright, theme.mark, theme.markDim] as const

/** Milliseconds per upward palette step. */
const FLOW_STEP_MS = 240

/**
 * Whale mark, 23×8 half-block cells. Generated from the DeepSeek logo:
 * `█` full cell, `▀` top half, `▄` bottom half.
 */
const WHALE_ROWS: readonly string[] = [
  '    ▄▄▄▄▄▄▄██    █▄',
  ' ▄████████████▄  ██████',
  '▄███████████████▄ ▀███▀',
  '██     ▀▀█████▀▀█████',
  '███       ▀████▄████▀',
  ' ███       ▀███████▀',
  '  ▀███▄▄███▄▄▀████▄▄',
  '    ▀▀▀███████▀  ▀▀▀',
]

const MARK_X = 2
const MARK_TEXT_GAP = 2
const MARK_WIDTH = 23
const MARK_HEIGHT = WHALE_ROWS.length
const MARK_TEXT_Y = 2

/** Width at which the mark sits beside the text block. */
const MARK_MIN_WIDTH = 80

/** Banner data. */
export interface BannerProps {
  /** Product name. Defaults to `coridis`. */
  readonly name?: string
  /** Product version, without the `v`. */
  readonly version?: string
  /** Active model id. */
  readonly model?: string
  /** Reasoning effort label. */
  readonly effort?: string
  /** Billing line, kept visible like the reference UI. */
  readonly billing?: string
  /** Working directory. */
  readonly workspace?: string
  /** Use ASCII fallbacks for the mark glyphs. Defaults to true. */
  readonly unicode?: boolean
  /**
   * Animation clock in milliseconds. The color band advances one row upward
   * every 240ms. Defaults to 0 (static snapshot, used by tests).
   */
  readonly now?: number
}

/** Draw the banner into `area`. */
export function drawBanner(buffer: CellBuffer, area: Rect, props: BannerProps = {}): void {
  if (area.width < 1 || area.height < 1) return

  const now = props.now ?? 0
  const showMark = area.width >= MARK_MIN_WIDTH && area.height >= MARK_HEIGHT
  const textX = area.x + (showMark ? MARK_X + MARK_WIDTH + MARK_TEXT_GAP : 2)
  const textY = area.y + (showMark ? MARK_TEXT_Y : 0)
  const maxWidth = Math.max(0, area.x + area.width - textX - 1)

  if (showMark) {
    drawWhale(buffer, area, now, props.unicode ?? true)
  }

  const title = `${props.name ?? 'coridis'} v${props.version ?? '0.0.0'}`
  buffer.writeClipped(textX, textY, maxWidth, title,
    paint(theme.textPrimary, theme.bgBase, { bold: true }))

  if (area.height >= textY - area.y + 2) {
    const model = props.model ?? 'deepseek-chat'
    const effort = props.effort ?? 'medium'
    const billing = props.billing ?? 'API Usage Billing'
    buffer.writeClipped(textX, textY + 1, maxWidth,
      `${model} with ${effort} effort · ${billing}`,
      paint(theme.textSecondary, theme.bgBase))
  }

  if (area.height >= textY - area.y + 3) {
    buffer.writeClipped(textX, textY + 2, maxWidth,
      props.workspace ?? '',
      paint(theme.textMuted, theme.bgBase))
  }
}

/** Draw the whale with a three-color band that moves upward. */
function drawWhale(buffer: CellBuffer, area: Rect, now: number, unicode: boolean): void {
  const phase = Math.floor(now / FLOW_STEP_MS)
  for (const [row, line] of WHALE_ROWS.entries()) {
    const color = PALETTE[positiveModulo(row + phase, PALETTE.length)]!
    for (const [col, cell] of [...line].entries()) {
      if (cell === ' ') continue
      buffer.write(area.x + MARK_X + col, area.y + row,
        unicode ? cell : '#',
        { fg: color.rgb, bg: theme.bgBase.rgb })
    }
  }
}

/** Positive remainder so negative phases still map into the palette. */
function positiveModulo(value: number, size: number): number {
  return ((value % size) + size) % size
}