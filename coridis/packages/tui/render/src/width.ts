/**
 * Display width of characters. This is intentionally a small wcwidth-style
 * implementation: combining marks are zero width, East Asian wide ranges and
 * the common emoji blocks are two columns, everything else is one.
 *
 * @module @coridis/tui-render/width
 */

const ZERO_WIDTH: readonly (readonly [number, number])[] = [
  [0x0300, 0x036f],
  [0x1ab0, 0x1aff],
  [0x1dc0, 0x1dff],
  [0x20d0, 0x20ff],
  [0xfe20, 0xfe2f],
]

const WIDE: readonly (readonly [number, number])[] = [
  [0x1100, 0x115f],
  [0x2329, 0x232a],
  [0x2e80, 0x303e],
  [0x3040, 0xa4cf],
  [0xac00, 0xd7a3],
  [0xf900, 0xfaff],
  [0xfe10, 0xfe19],
  [0xfe30, 0xfe6f],
  [0xff00, 0xff60],
  [0xffe0, 0xffe6],
  [0x1f300, 0x1f64f],
  [0x1f900, 0x1f9ff],
  [0x20000, 0x3fffd],
]

function inRanges(codePoint: number, ranges: readonly (readonly [number, number])[]): boolean {
  for (const range of ranges) {
    if (codePoint >= range[0] && codePoint <= range[1]) return true
  }
  return false
}

/** Width of one Unicode code point. */
export function codePointWidth(codePoint: number): number {
  if (codePoint === 0) return 0
  if (codePoint < 32 || (codePoint >= 0x7f && codePoint < 0xa0)) return 0
  if (inRanges(codePoint, ZERO_WIDTH)) return 0
  if (inRanges(codePoint, WIDE)) return 2
  return 1
}

/** Width of one code point string. */
export function charWidth(char: string): number {
  const codePoint = char.codePointAt(0)
  return codePoint === undefined ? 0 : codePointWidth(codePoint)
}

/** Width of a string as it displays in a terminal. */
export function stringWidth(text: string): number {
  let width = 0
  for (const char of text) width += charWidth(char)
  return width
}
