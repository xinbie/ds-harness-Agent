/**
 * Conversation projection. User turns keep the `>` marker, assistant prose is
 * rendered as light Markdown (headings, emphasis, code, lists, quotes, links),
 * and tool/system rows stay plain. Only the most recent rows that fit are
 * drawn.
 *
 * @module @coridis/tui-components/transcript
 */

import { stringWidth, truncate, wrapText } from '@coridis/tui-render'
import type { CellBuffer, Rect } from '@coridis/tui-render'
import { theme } from '@coridis/tui-theme'
import { icon } from './icons.ts'
import { renderMarkdown } from './markdown.ts'
import type { MarkdownStyle } from './markdown.ts'
import { paint } from './style.ts'

/** One rendered conversation entry. */
export interface TranscriptEntry {
  readonly role: 'user' | 'assistant' | 'tool' | 'system' | 'error'
  readonly text: string
  readonly name?: string
  /** Distinguishes a tool call from its result in the transcript. */
  readonly toolState?: 'call' | 'result'
}

interface Span {
  readonly text: string
  readonly style: ReturnType<typeof paint>
}

interface Line {
  readonly prefix: string
  readonly prefixStyle: ReturnType<typeof paint>
  readonly segments: readonly Span[]
  /** Render as a full-width horizontal rule. */
  readonly rule?: boolean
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
    if (line.rule === true) {
      buffer.drawHorizontal(y, area.x, area.width, unicode ? '─' : '-',
        paint(theme.borderStrong, theme.bgBase))
      continue
    }
    buffer.write(area.x, y, line.prefix, line.prefixStyle)
    let column = area.x + stringWidth(line.prefix)
    for (const span of line.segments) {
      buffer.write(column, y, span.text, span.style)
      column += stringWidth(span.text)
    }
  }
}

function buildLines(
  entries: readonly TranscriptEntry[],
  width: number,
  running: boolean,
  unicode: boolean,
): Line[] {
  const lines: Line[] = []

  for (const [entryIndex, entry] of entries.entries()) {
    const next = entries[entryIndex + 1]
    const prefix = prefixFor(entry, unicode)
    const prefixWidth = stringWidth(prefix)
    const bodyWidth = Math.max(1, width - prefixWidth)
    const prefixStyle = prefixStyleFor(entry)

    if (entry.role === 'assistant' && entry.name === undefined) {
      for (const [index, mdLine] of renderMarkdown(entry.text, bodyWidth, unicode).entries()) {
        if (mdLine.rule === true) {
          lines.push({ prefix: '', prefixStyle: paint(), segments: [], rule: true })
          continue
        }
        if (mdLine.blank === true || mdLine.segments.length === 0) {
          lines.push(blankLine())
          continue
        }
        lines.push({
          prefix: index === 0 ? prefix : ' '.repeat(prefixWidth),
          prefixStyle,
          segments: mdLine.segments.map(segment => ({
            text: segment.text,
            style: markdownSpanStyle(segment.style),
          })),
        })
      }
    } else {
      const body = bodyFor(entry, unicode)
      const bodyStyle = bodyStyleFor(entry)
      const bodyLines = body === '' ? [''] : wrapText(body, bodyWidth)
      for (const [index, text] of bodyLines.entries()) {
        lines.push({
          prefix: index === 0 ? prefix : ' '.repeat(prefixWidth),
          prefixStyle,
          segments: splitUrls(truncate(text, bodyWidth), bodyStyle),
        })
      }
    }

    // Tool rows glue to the prose around them. A blank line is only inserted
    // between two prose entries, which keeps several tool rounds visible.
    if (next !== undefined && entry.role !== 'tool' && next.role !== 'tool') {
      lines.push(blankLine())
    }
  }

  if (running) {
    const last = lines[lines.length - 1]
    if (last !== undefined && last.segments.length > 0) lines.push(blankLine())
    const marker = `${icon('spinner', unicode)} Working…`
    lines.push({
      prefix: '',
      prefixStyle: paint(),
      segments: [{ text: marker, style: paint(theme.accentText, theme.bgBase) }],
    })
  }

  return lines
}

function blankLine(): Line {
  return { prefix: '', prefixStyle: paint(), segments: [] }
}

/** Highlight bare URLs inside plain (non-Markdown) rows, e.g. tool results. */
function splitUrls(text: string, style: ReturnType<typeof paint>): Span[] {
  const spans: Span[] = []
  const pattern = /https?:\/\/[^\s]+/g
  let last = 0
  for (const match of text.matchAll(pattern)) {
    const index = match.index ?? 0
    const url = match[0].replace(/[.,;:!?\]]+$/, '')
    if (index > last) spans.push({ text: text.slice(last, index), style })
    spans.push({ text: url, style: paint(theme.mark, theme.bgBase) })
    last = index + url.length
  }
  if (last < text.length) spans.push({ text: text.slice(last), style })
  return spans.length > 0 ? spans : [{ text, style }]
}

function markdownSpanStyle(style: MarkdownStyle): ReturnType<typeof paint> {
  switch (style) {
    case 'bold':
    case 'heading':
      return paint(theme.mark, theme.bgBase, { bold: true })
    case 'italic':
      return paint(theme.textPrimary, theme.bgBase, { dim: true })
    case 'code':
      return paint(theme.textSecondary, theme.bgCard)
    case 'link':
      return paint(theme.mark, theme.bgBase)
    case 'url':
      return paint(theme.markDim, theme.bgBase)
    case 'muted':
      return paint(theme.textMuted, theme.bgBase)
    case 'marker':
      return paint(theme.brand, theme.bgBase)
    case 'text':
      return paint(theme.textPrimary, theme.bgBase)
  }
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