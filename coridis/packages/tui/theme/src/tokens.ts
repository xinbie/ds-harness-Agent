/**
 * The approved TUI palette from `docs/tui-style.md`.
 *
 * Components address tokens by name; only this module knows hex values. The
 * `ansi256` field is the documented fallback so a 256-color terminal renders
 * the same intentional palette rather than the nearest cube color.
 *
 * @module @coridis/tui-theme/tokens
 */

import { hexToRgb } from './color.ts'
import type { Rgb } from './color.ts'

/** One named palette entry. */
export interface ColorToken {
  readonly hex: string
  readonly ansi256: number
  readonly rgb: Rgb
}

function token(hex: string, ansi256: number): ColorToken {
  return { hex, ansi256, rgb: hexToRgb(hex) }
}

/** Every visual token used by the TUI. */
export const theme = {
  bgBase: token('#0C0C0C', 232),
  bgSidebar: token('#111111', 233),
  bgCard: token('#1A1A1A', 234),
  bgRaised: token('#242424', 235),
  bgSelected: token('#262626', 235),
  bgBadge: token('#2F5D8A', 67),
  borderSubtle: token('#2B2B2B', 235),
  borderStrong: token('#414141', 238),
  textPrimary: token('#F2F0ED', 231),
  textSecondary: token('#B8B4AE', 187),
  textMuted: token('#8A8680', 145),
  textFaint: token('#5C5954', 102),
  brand: token('#D97757', 174),
  brandBright: token('#E89275', 216),
  brandDim: token('#A85B43', 137),
  markBright: token('#CFE8FF', 195),
  mark: token('#9CCBFF', 153),
  markDim: token('#6FA9E0', 110),
  accent: token('#D97757', 174),
  accentHover: token('#E89275', 216),
  accentActive: token('#B45F45', 173),
  accentText: token('#E0A18A', 181),
  accentBadgeText: token('#F4F8FC', 231),
  success: token('#7FB08A', 109),
  warning: token('#D2B07A', 180),
  danger: token('#E08A8A', 181),
  info: token('#8FA9CC', 146),
} as const

/** Name of one palette entry. */
export type ThemeTokenName = keyof typeof theme

/** Value of one palette entry. */
export type ThemeToken = (typeof theme)[ThemeTokenName]
