/**
 * Color math shared by the theme tokens and the ANSI encoder. The render layer
 * never guesses terminal capability; the app detects it once and passes the
 * resulting {@link ColorMode} down.
 *
 * @module @coridis/tui-theme/color
 */

/** One 24-bit color. */
export interface Rgb {
  readonly r: number
  readonly g: number
  readonly b: number
}

/** Terminal color capability. */
export type ColorMode = 'truecolor' | '256' | 'mono'

/** Parse `#RRGGBB` (or `RRGGBB`) into channels. */
export function hexToRgb(hex: string): Rgb {
  const normalized = hex.startsWith('#') ? hex.slice(1) : hex
  if (!/^[0-9a-fA-F]{6}$/.test(normalized)) {
    throw new Error(`invalid hex color: ${hex}`)
  }
  return {
    r: Number.parseInt(normalized.slice(0, 2), 16),
    g: Number.parseInt(normalized.slice(2, 4), 16),
    b: Number.parseInt(normalized.slice(4, 6), 16),
  }
}

/**
 * Map an RGB color onto the xterm 256-color cube.
 *
 * Grays use the dedicated 232–255 ramp; everything else uses the 6×6×6 cube
 * at 16–231. This is the same approximation most terminal libraries use.
 */
export function rgbToAnsi256(color: Rgb): number {
  const { r, g, b } = color
  if (r === g && g === b) {
    if (r < 8) return 16
    if (r > 248) return 231
    return Math.round(((r - 8) / 247) * 24) + 232
  }
  const toCube = (value: number): number => Math.round((value / 255) * 5)
  return 16 + 36 * toCube(r) + 6 * toCube(g) + toCube(b)
}

/** Detect color capability from the environment. */
export function detectColorMode(env: NodeJS.ProcessEnv = process.env): ColorMode {
  if (env.NO_COLOR !== undefined && env.NO_COLOR !== '') return 'mono'
  if (env.FORCE_COLOR === '0') return 'mono'
  if (env.FORCE_COLOR === '3') return 'truecolor'
  if (env.COLORTERM === 'truecolor' || env.COLORTERM === '24bit') return 'truecolor'
  if (env.FORCE_COLOR === '2') return '256'
  if (env.TERM?.includes('256color') === true) return '256'
  // A conservative default: 256 colors work on virtually every modern
  // terminal, and the encoder degrades to bold/dim under NO_COLOR.
  return '256'
}
