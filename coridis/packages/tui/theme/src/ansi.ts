/**
 * SGR encoding for cells. The renderer keeps a logical {@link Style}; this
 * module is the only place that turns it into escape sequences, which makes
 * truecolor/256/mono behavior testable without a terminal.
 *
 * @module @coridis/tui-theme/ansi
 */

import { rgbToAnsi256 } from './color.ts'
import type { ColorMode, Rgb } from './color.ts'

/** Logical text style carried by a cell. */
export interface Style {
  readonly fg?: Rgb
  readonly bg?: Rgb
  readonly bold?: boolean
  readonly dim?: boolean
  readonly inverse?: boolean
}

/** Reset every attribute. */
export const RESET = '\x1b[0m'

/** Encode one foreground or background color. */
export function colorSgr(color: Rgb, layer: 'fg' | 'bg', mode: ColorMode): string {
  if (mode === 'mono') return ''
  const prefix = layer === 'fg' ? 38 : 48
  if (mode === 'truecolor') {
    return `\x1b[${prefix};2;${color.r};${color.g};${color.b}m`
  }
  return `\x1b[${prefix};5;${rgbToAnsi256(color)}m`
}

/** Encode a complete style. Mono keeps bold/dim/inverse, drops color. */
export function sgr(style: Style, mode: ColorMode): string {
  let out = ''
  if (style.bold === true) out += '\x1b[1m'
  if (style.dim === true) out += '\x1b[2m'
  if (style.inverse === true) out += '\x1b[7m'
  if (style.fg !== undefined) out += colorSgr(style.fg, 'fg', mode)
  if (style.bg !== undefined) out += colorSgr(style.bg, 'bg', mode)
  return out
}

/** True when two styles would produce the same escape sequence. */
export function stylesEqual(left: Style, right: Style): boolean {
  return sameColor(left.fg, right.fg)
    && sameColor(left.bg, right.bg)
    && left.bold === right.bold
    && left.dim === right.dim
    && left.inverse === right.inverse
}

function sameColor(left: Rgb | undefined, right: Rgb | undefined): boolean {
  if (left === undefined || right === undefined) return left === right
  return left.r === right.r && left.g === right.g && left.b === right.b
}
