/**
 * Conversation projection. User turns keep the `>` marker, assistant prose is
 * unadorned, and tool/system rows stay quiet. Only the most recent rows that
 * fit are drawn.
 *
 * @module @coridis/tui-components/transcript
 */

import { stringWidth, truncate, wrapText } from '@coridis/tui-render'
import type { CellBuffer, Rect } from '@coridis/tui-render'
import { theme } from '@coridis/tui-theme'
import { icon } from './icons.ts'
import { paint } from './style.ts'

/** One rendered conversation entry. */
export interface TranscriptEntry {
  readonly role: 'user' | 'assistant' | 'tool' | 'system' | 'error'
  readonly text: string
  readonly name?: string
  /** Distinguishes a tool call from its result in the transcript. */
  readonly toolState?: 'call' | 'result'
}

interface Line {
  readonly prefix: string
  readonly body: string
  readonly prefixStyle: ReturnType<typeof paint>
  readonly bodyStyle: ReturnType<typeof paint>
}

/** Maximum number of lines the transcript can scroll up from the live bottom. */
export function maxTranscriptScroll(
  entries: readonly TranscriptEntry[],
  width: number,
  height: number,
  running = false,
  unicode = true,
): number {
  if (width < 2 || height < 1) return 0
  return Math.max(0, buildLines(entries, width, running, unicode).length - height)
}

/** Draw the transcript into `area`; `scrollOffset` is lines up from the bottom. */
export function drawTranscript(
  buffer: CellBuffer,
  area: Rect,
  entries: readonly TranscriptEntry[],
  running = false,
  unicode = true,
  scrollOffset = 0,
): void {
  if (area.width < 2 || area.height < 1) return
  const lines = buildLines(entries, area.width, running, unicode)
  const maxOffset = Math.max(0, lines.length - area.height)
  const offset = Math.min(Math.max(0, Math.floor(scrollOffset)), maxOffset)
  const end = lines.length - offset
  const start = Math.max(0, end - area.height)
  const visible = lines.slice(start, end)
  for (const [index, line] of visible.entries()) {
    const y = area.y + index
    buffer.write(area.x, y, line.prefix, line.prefixStyle)
    buffer.write(area.x + stringWidth(line.prefix), y, line.body, line.bodyStyle)
  }
}

function buildLines(
  entries: readonly TranscriptEntry[],
  width: number,
  running: boolean,
  unicode: boolean,
): Line[] {
  const lines: Line[] = []

  for (const entry of entries) {
    const prefix = prefixFor(entry, unicode)
    const prefixWidth = stringWidth(prefix)
    const bodyWidth = Math.max(1, width - prefixWidth)
    const body = bodyFor(entry, unicode)
    const bodyLines = body === '' ? [''] : wrapText(body, bodyWidth)
    const bodyStyle = bodyStyleFor(entry)
    for (const [index, body] of bodyLines.entries()) {
      lines.push({
        prefix: index === 0 ? prefix : ' '.repeat(prefixWidth),
        body: truncate(body, bodyWidth),
        prefixStyle: prefixStyleFor(entry),
        bodyStyle,
      })
    }
    lines.push({ prefix: '', body: '', prefixStyle: paint(), bodyStyle: paint() })
  }

  if (running) {
    const marker = `${icon('spinner', unicode)} Working…`
    lines.push({
      prefix: '',
      body: marker,
      prefixStyle: paint(),
      bodyStyle: paint(theme.accentText, theme.bgBase),
    })
  }

  return lines
}

function bodyFor(entry: TranscriptEntry, unicode: boolean): string {
  if (entry.name === undefined) return entry.text
  if (entry.toolState === 'call') {
    return entry.text === '' ? entry.name : `${entry.name} ${entry.text}`
  }
  if (entry.toolState === 'result') {
    const arrow = unicode ? ' → ' : ' -> '
    return entry.text === '' ? entry.name : `${entry.name}${arrow}${entry.text}`
  }
  return entry.text
}

function prefixFor(entry: TranscriptEntry, unicode: boolean): string {
  switch (entry.role) {
    case 'user':
      return '> '
    case 'assistant':
      return '  '
    case 'tool':
      return `  ${icon('folder', unicode)} `
    case 'system':
      return unicode ? '  • ' : '  * '
    case 'error':
      return `  ${icon('cross', unicode)} `
  }
}

function prefixStyleFor(entry: TranscriptEntry): ReturnType<typeof paint> {
  switch (entry.role) {
    case 'user':
      return paint(theme.textMuted, theme.bgBase)
    case 'tool':
      return paint(theme.textSecondary, theme.bgBase)
    case 'system':
      return paint(theme.textMuted, theme.bgBase)
    case 'error':
      return paint(theme.danger, theme.bgBase)
    case 'assistant':
      return paint(undefined, theme.bgBase)
  }
}

function bodyStyleFor(entry: TranscriptEntry): ReturnType<typeof paint> {
  switch (entry.role) {
    case 'user':
    case 'assistant':
      return paint(theme.textPrimary, theme.bgBase)
    case 'tool':
    case 'system':
      return paint(theme.textMuted, theme.bgBase)
    case 'error':
      return paint(theme.danger, theme.bgBase)
  }
}
