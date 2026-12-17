/**
 * Boxed prompt with an action row. A rounded light-blue frame surrounds the
 * editable text and a Stop button; the button turns on while a turn runs and
 * is clickable (the app hit-tests `stopButtonRect`).
 *
 * @module @coridis/tui-components/composer
 */

import { charWidth, stringWidth } from '@coridis/tui-render'
import type { CellBuffer, Rect } from '@coridis/tui-render'
import { theme } from '@coridis/tui-theme'
import { paint } from './style.ts'

const PROMPT = '> '
const PREFIX_WIDTH = 2
const BOX_MARGIN = 1
const LEFT_PAD = 1
const RIGHT_PAD = 1

/** Label rendered inside the stop button. */
export const STOP_LABEL = '[ Stop ]'

/** Border rows a boxed composer adds around the input (top, action, bottom). */
export const COMPOSER_EXTRA_ROWS = 3

/** Composer content and cursor. */
export interface ComposerProps {
  readonly value: string
  /** Caret offset in UTF-16 code units. Defaults to the end. */
  readonly cursor?: number
  readonly placeholder?: string
  readonly focused?: boolean
  readonly unicode?: boolean
  readonly maxLines?: number
  /** Whether a turn is running; enables the stop button. */
  readonly running?: boolean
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

/** Screen rectangle of the stop button inside one composer area. */
export function stopButtonRect(area: Rect): Rect {
  const width = stringWidth(STOP_LABEL)
  return {
    x: area.x + area.width - width - BOX_MARGIN - 1,
    y: area.y + area.height - 2,
    width,
    height: 1,
  }
}

/** Draw the boxed prompt inside `area`, falling back to a plain line when small. */
export function drawComposer(buffer: CellBuffer, area: Rect, props: ComposerProps): void {
  if (area.width < 4 || area.height < 1) return
  if (area.width < 12 || area.height < COMPOSER_EXTRA_ROWS + 1) {
    drawPlainComposer(buffer, area, props)
    return
  }

  const unicode = props.unicode ?? true
  const running = props.running ?? false
  const boxX = area.x + BOX_MARGIN
  const boxWidth = area.width - BOX_MARGIN * 2
  const boxY = area.y
  const boxHeight = area.height
  const border = paint(running ? theme.mark : theme.markDim, theme.bgBase)
  const glyphs = unicode
    ? { tl: '╭', tr: '╮', bl: '╰', br: '╯', h: '─', v: '│' }
    : { tl: '+', tr: '+', bl: '+', br: '+', h: '-', v: '|' }

  // Frame.
  buffer.write(boxX, boxY, glyphs.tl + glyphs.h.repeat(boxWidth - 2) + glyphs.tr, border)
  for (let row = 1; row < boxHeight - 1; row++) {
    buffer.write(boxX, boxY + row, glyphs.v, border)
    buffer.write(boxX + boxWidth - 1, boxY + row, glyphs.v, border)
  }
  buffer.write(boxX, boxY + boxHeight - 1,
    glyphs.bl + glyphs.h.repeat(boxWidth - 2) + glyphs.br, border)

  const innerWidth = boxWidth - 2
  const inputRows = Math.max(1, boxHeight - COMPOSER_EXTRA_ROWS)
  const actionY = boxY + boxHeight - 2
  const contentX = boxX + 1 + LEFT_PAD + PREFIX_WIDTH
  const contentWidth = Math.max(1, innerWidth - LEFT_PAD - PREFIX_WIDTH - RIGHT_PAD)

  const cursor = clampCursor(props.value, props.cursor ?? props.value.length)
  const layout = layoutPrompt(props.value, cursor, contentWidth)
  const maxLines = Math.max(1, Math.min(props.maxLines ?? inputRows, inputRows))
  const maxStart = Math.max(0, layout.lines.length - maxLines)
  const start = Math.max(0, Math.min(layout.cursorLine - maxLines + 1, maxStart))
  const placeholder = props.placeholder ?? ''

  for (let row = 0; row < maxLines; row++) {
    const y = boxY + 1 + row
    if (row === 0) {
      buffer.write(boxX + 1 + LEFT_PAD, y, PROMPT,
        paint(theme.textSecondary, theme.bgBase))
    }
    const line = layout.lines[start + row]
    if (line === undefined) break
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
      if (cursorX < boxX + boxWidth - 1) {
        buffer.write(cursorX, boxY + 1 + cursorRow, '█',
          paint(theme.textPrimary, theme.bgBase))
      }
    }
  }

  // Action row: state hint on the left, Stop button on the right.
  const hint = running ? 'Working…' : 'Enter send · Ctrl+C stop'
  buffer.writeClipped(boxX + 1 + LEFT_PAD, actionY, Math.max(1, innerWidth - 2), hint,
    paint(running ? theme.mark : theme.textFaint, theme.bgBase))

  const button = stopButtonRect(area)
  const label = STOP_LABEL
  const buttonX = button.x
  if (buttonX >= boxX + 1 && buttonX + button.width <= boxX + boxWidth - 1) {
    if (running) {
      for (let col = 0; col < button.width; col++) {
        buffer.write(buttonX + col, actionY, ' ',
          { fg: theme.bgBase.rgb, bg: theme.markDim.rgb })
      }
      buffer.write(buttonX, actionY, label,
        { fg: theme.bgBase.rgb, bg: theme.markDim.rgb, bold: true })
    } else {
      buffer.write(buttonX, actionY, label, paint(theme.textFaint, theme.bgBase, { dim: true }))
    }
  }
}

/** Legacy borderless prompt used when the box does not fit. */
function drawPlainComposer(buffer: CellBuffer, area: Rect, props: ComposerProps): void {
  const unicode = props.unicode ?? true
  void unicode
  const contentWidth = Math.max(1, area.width - 1 - PREFIX_WIDTH - RIGHT_PAD)
  const cursor = clampCursor(props.value, props.cursor ?? props.value.length)
  const layout = layoutPrompt(props.value, cursor, contentWidth)
  const maxLines = Math.max(1, Math.min(props.maxLines ?? area.height, area.height))
  const maxStart = Math.max(0, layout.lines.length - maxLines)
  const start = Math.max(0, Math.min(layout.cursorLine - maxLines + 1, maxStart))
  const contentX = area.x + 1 + PREFIX_WIDTH
  const placeholder = props.placeholder ?? ''

  buffer.write(area.x + 1, area.y, PROMPT, paint(theme.textSecondary, theme.bgBase))
  for (let row = 0; row < maxLines; row++) {
    const line = layout.lines[start + row]
    if (line === undefined) break
    const y = area.y + row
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
        buffer.write(cursorX, area.y + cursorRow, '█', paint(theme.textPrimary, theme.bgBase))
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