/**
 * Width-aware text helpers used by every component.
 *
 * @module @coridis/tui-render/text
 */

import { charWidth, stringWidth } from './width.ts'

/** Truncate to `maxWidth` columns, appending `ellipsis` when shortened. */
export function truncate(text: string, maxWidth: number, ellipsis = '…'): string {
  if (maxWidth <= 0) return ''
  if (stringWidth(text) <= maxWidth) return text
  const ellipsisWidth = stringWidth(ellipsis)
  if (ellipsisWidth > maxWidth) return ''
  const limit = maxWidth - ellipsisWidth
  let out = ''
  let width = 0
  for (const char of text) {
    const next = charWidth(char)
    if (width + next > limit) break
    out += char
    width += next
  }
  return `${out}${ellipsis}`
}

/**
 * Wrap at word boundaries, falling back to a hard break when a single word is
 * wider than the available columns.
 */
export function wrapText(text: string, width: number): string[] {
  if (width <= 0) return []
  const lines: string[] = []

  for (const paragraph of text.split('\n')) {
    if (paragraph === '') {
      lines.push('')
      continue
    }

    let line = ''
    let lineWidth = 0
    let lastSpace = -1

    for (const char of paragraph) {
      const next = charWidth(char)
      if (lineWidth + next > width && line !== '') {
        if (lastSpace > 0) {
          lines.push(line.slice(0, lastSpace))
          line = line.slice(lastSpace + 1)
        } else {
          lines.push(line)
          line = ''
        }
        lineWidth = stringWidth(line)
        lastSpace = line.lastIndexOf(' ')
      }
      if (char === ' ' && line === '') continue
      line += char
      lineWidth += next
      if (char === ' ') lastSpace = line.length - 1
    }
    lines.push(line)
  }

  return lines
}

/** Pad with spaces on the right to exactly `width` columns. */
export function padTo(text: string, width: number): string {
  const missing = width - stringWidth(text)
  return missing > 0 ? `${text}${' '.repeat(missing)}` : text
}

/** Pad with spaces on the left to exactly `width` columns. */
export function padStartTo(text: string, width: number): string {
  const missing = width - stringWidth(text)
  return missing > 0 ? `${' '.repeat(missing)}${text}` : text
}
