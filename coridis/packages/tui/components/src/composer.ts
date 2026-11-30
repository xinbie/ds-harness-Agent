/**
 * The prompt line under the product banner. It is deliberately not a card:
 * a `>` marker, the editable text, and a block caret on the base surface.
 * Long input wraps by display width and scrolls to keep the caret visible.
 *
 * @module @coridis/tui-components/composer
 */

import { charWidth } from '@coridis/tui-render'
import type { CellBuffer, Rect } from '@coridis/tui-render'
import { theme } from '@coridis/tui-theme'
import { paint } from './style.ts'

const PROMPT_LEFT = 1
const PROMPT = '> '
const PREFIX_WIDTH = 2
const RIGHT_PAD = 1

/** Composer content and cursor. */
export interface ComposerProps {
  readonly value: string
  /** Caret offset in UTF-16 code units. Defaults to the end. */
  readonly cursor?: number
  readonly placeholder?: string
  readonly focused?: boolean
  readonly unicode?: boolean
  readonly maxLines?: number
}

/** One visual prompt line. */
export interface PromptLine {
  readonly text: string
}

/** Wrapped input plus the caret coordinate in the wrapped result. */
export interface PromptLayout {
  readonly lines: readonly PromptLine[]
  readonly cursorLine: number
  readonly cursorColumn: number
}

/** Draw the prompt inside `area`. */
export function drawComposer(buffer: CellBuffer, area: Rect, props: ComposerProps): void {
  if (area.width < 4 || area.height < 1) return

  const cursor = clampCursor(props.value, props.cursor ?? props.value.length)
  const contentWidth = Math.max(1, area.width - PROMPT_LEFT - PREFIX_WIDTH - RIGHT_PAD)
  const layout = layoutPrompt(props.value, cursor, contentWidth)
  const maxLines = Math.max(1, Math.min(props.maxLines ?? area.height, area.height))
  const maxStart = Math.max(0, layout.lines.length - maxLines)
  const start = Math.max(0, Math.min(layout.cursorLine - maxLines + 1, maxStart))
  const contentX = area.x + PROMPT_LEFT + PREFIX_WIDTH
  const placeholder = props.placeholder ?? ''

  buffer.write(area.x + PROMPT_LEFT, area.y, PROMPT,
    paint(theme.textSecondary, theme.bgBase))

  for (let row = 0; row < maxLines; row++) {
    const line = layout.lines[start + row]
    if (line === undefined) break
    const y = area.y + row
    if (row > 0) {
      buffer.drawHorizontal(y, area.x + PROMPT_LEFT, PREFIX_WIDTH, ' ',
        paint(undefined, theme.bgBase))
    }
    if (props.value === '' && placeholder !== '') {
      buffer.writeClipped(contentX, y, contentWidth, placeholder,
        paint(theme.textFaint, theme.bgBase))
    } else if (line.text !== '') {
      buffer.writeClipped(contentX, y, contentWidth, line.text,
        paint(theme.textPrimary, theme.bgBase))
    }
  }

  if (props.focused ?? true) {
    const cursorRow = layout.cursorLine - start
    if (cursorRow >= 0 && cursorRow < maxLines) {
      const cursorX = contentX + layout.cursorColumn
      if (cursorX < area.x + area.width) {
        buffer.write(cursorX, area.y + cursorRow, '█',
          paint(theme.textPrimary, theme.bgBase))
      }
    }
  }
}

/** Number of visual rows the current value needs at `width` content columns. */
export function composerLineCount(value: string, width: number, cursor = value.length): number {
  return layoutPrompt(value, cursor, Math.max(1, width)).lines.length
}

/**
 * Wrap input by display width and locate the caret. Wrapping is a hard break
 * at the column limit so the caret coordinate stays deterministic even while
 * the user is editing the middle of a long word.
 */
export function layoutPrompt(value: string, cursor: number, width: number): PromptLayout {
  const limit = Math.max(1, Math.floor(width))
  const target = clampCursor(value, cursor)
  const lines: PromptLine[] = []
  let line = ''
  let column = 0
  let index = 0
  let cursorLine = 0
  let cursorColumn = 0

  const mark = (): void => {
    if (index === target) {
      cursorLine = lines.length
      cursorColumn = column
    }
  }

  mark()
  for (const char of value) {
    if (char === '\n') {
      lines.push({ text: line })
      line = ''
      column = 0
      index += char.length
      mark()
      continue
    }

    const next = charWidth(char)
    if (column + next > limit && line !== '') {
      lines.push({ text: line })
      line = ''
      column = 0
      mark()
    }

    line += char
    column += next
    index += char.length
    mark()
  }

  if (index === target && column >= limit) {
    lines.push({ text: line })
    cursorLine = lines.length
    cursorColumn = 0
    lines.push({ text: '' })
  } else {
    lines.push({ text: line })
  }

  return { lines, cursorLine, cursorColumn }
}

function clampCursor(value: string, cursor: number): number {
  if (!Number.isFinite(cursor)) return value.length
  return Math.max(0, Math.min(Math.floor(cursor), value.length))
}
