/**
 * Lightweight Markdown renderer for assistant prose. It covers the subset the
 * model actually emits in a terminal: headings, emphasis, inline code, fenced
 * code blocks, lists, blockquotes, links, and horizontal rules. Output is
 * pre-wrapped to the requested display width.
 *
 * @module @coridis/tui-components/markdown
 */

import { stringWidth } from '@coridis/tui-render'

/** Inline/block emphasis carried by one span. */
export type MarkdownStyle =
  | 'text'
  | 'bold'
  | 'italic'
  | 'code'
  | 'link'
  | 'url'
  | 'muted'
  | 'marker'
  | 'heading'

/** One styled span inside a rendered line. */
export interface MarkdownSegment {
  readonly text: string
  readonly style: MarkdownStyle
}

/** One rendered Markdown line, already wrapped to width. */
export interface MarkdownLine {
  readonly segments: readonly MarkdownSegment[]
  /** Render as a horizontal rule (`---`). */
  readonly rule?: boolean
  /** Render as an empty separator line. */
  readonly blank?: boolean
}

const MAX_LINES = 2_000
const FENCE = /^```/
const HEADING = /^(#{1,6})\s+(.*?)\s*#*\s*$/
const RULE = /^\s*([-*_])(\s*\1){2,}\s*$/
const QUOTE = /^>\s?(.*)$/
const LIST = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/

/** Render Markdown text into wrapped, styled lines. */
export function renderMarkdown(
  text: string,
  width: number,
  unicode = true,
): MarkdownLine[] {
  const limit = Math.max(1, Math.floor(width))
  const source = text.replace(/\r\n?/g, '\n').split('\n')
  const lines: MarkdownLine[] = []
  let inCode = false
  let codeLines: string[] = []

  const pushBlank = (): void => {
    const last = lines[lines.length - 1]
    if (lines.length > 0 && last?.blank !== true) lines.push({ segments: [], blank: true })
  }
  const flushCode = (): void => {
    for (const code of codeLines) {
      lines.push(...wrapTokens(
        [{ text: ' ', style: 'code' }],
        [{ text: code === '' ? ' ' : code, style: 'code' }],
        limit,
        1,
      ))
    }
    codeLines = []
  }

  for (const raw of source) {
    if (FENCE.test(raw)) {
      if (inCode) {
        flushCode()
        inCode = false
      } else {
        inCode = true
      }
      continue
    }
    if (inCode) {
      codeLines.push(raw)
      continue
    }

    if (raw.trim() === '') {
      pushBlank()
      continue
    }

    if (RULE.test(raw)) {
      lines.push({ segments: [], rule: true })
      continue
    }

    const heading = HEADING.exec(raw)
    if (heading !== null) {
      const segments = parseInline(heading[2] ?? '').map(segment => ({
        text: segment.text,
        style: 'heading' as const,
      }))
      lines.push(...wrapTokens([], segments, limit, 0))
      continue
    }

    const quote = QUOTE.exec(raw)
    if (quote !== null) {
      lines.push(...wrapTokens(
        [{ text: unicode ? '│ ' : '| ', style: 'muted' }],
        parseInline(quote[1] ?? ''),
        limit,
        2,
      ))
      continue
    }

    const list = LIST.exec(raw)
    if (list !== null) {
      const leading = Math.min((list[1] ?? '').length, Math.max(0, limit - 2))
      const marker = list[2] ?? '-'
      const prefix = `${' '.repeat(leading)}${marker} `
      const indent = Math.min(stringWidth(prefix), Math.max(0, limit - 1))
      lines.push(...wrapTokens(
        [{ text: prefix, style: 'marker' }],
        parseInline(list[3] ?? ''),
        limit,
        indent,
      ))
      continue
    }

    lines.push(...wrapTokens([], parseInline(raw), limit, 0))
  }

  if (inCode) flushCode()

  while (lines.length > 0 && lines[lines.length - 1]?.blank === true) lines.pop()
  if (lines.length > MAX_LINES) {
    lines.length = MAX_LINES
    lines.push({ segments: [{ text: '…', style: 'muted' }] })
  }
  return lines
}

/** Parse inline emphasis, code spans, and links. Unmatched markers stay literal. */
export function parseInline(text: string): MarkdownSegment[] {
  const segments: MarkdownSegment[] = []
  let buffer = ''
  const flush = (style: MarkdownStyle = 'text'): void => {
    if (buffer !== '') {
      segments.push({ text: buffer, style })
      buffer = ''
    }
  }

  let index = 0
  while (index < text.length) {
    const char = text[index]!

    if (text.startsWith('**', index) || text.startsWith('__', index)) {
      const marker = text.slice(index, index + 2)
      const end = text.indexOf(marker, index + 2)
      if (end !== -1) {
        flush()
        const inner = text.slice(index + 2, end)
        if (inner !== '') segments.push({ text: inner, style: 'bold' })
        index = end + 2
        continue
      }
    }

    if (char === '`') {
      const end = text.indexOf('`', index + 1)
      if (end !== -1) {
        flush()
        const inner = text.slice(index + 1, end)
        segments.push({ text: inner === '' ? ' ' : inner, style: 'code' })
        index = end + 1
        continue
      }
    }

    if (char === '[') {
      const link = /^\[([^\]]+)\]\(([^)\s]+)\)/.exec(text.slice(index))
      if (link !== null) {
        flush()
        segments.push({ text: link[1]!, style: 'link' })
        if (link[2] !== link[1]) segments.push({ text: ` (${link[2]})`, style: 'url' })
        index += link[0].length
        continue
      }
    }

    if (char === '*' || char === '_') {
      const end = text.indexOf(char, index + 1)
      if (end > index + 1) {
        flush()
        segments.push({ text: text.slice(index + 1, end), style: 'italic' })
        index = end + 1
        continue
      }
    }

    if (char === 'h' && /^https?:\/\//.test(text.slice(index))) {
      const match = /^https?:\/\/[^\s)]+/.exec(text.slice(index))
      if (match !== null) {
        flush()
        segments.push({ text: match[0], style: 'link' })
        index += match[0].length
        continue
      }
    }

    buffer += char
    index += 1
  }

  flush()
  return segments
}

interface Token {
  readonly text: string
  readonly style: MarkdownStyle
}

function tokenize(segments: readonly MarkdownSegment[]): Token[] {
  const tokens: Token[] = []
  for (const segment of segments) {
    for (const part of segment.text.match(/\s+|[^\s]+/g) ?? []) {
      if (/^\s+$/.test(part)) {
        tokens.push({ text: part.replace(/\n/g, ' '), style: segment.style })
        continue
      }
      let buffer = ''
      for (const char of part) {
        if (stringWidth(char) >= 2) {
          if (buffer !== '') {
            tokens.push({ text: buffer, style: segment.style })
            buffer = ''
          }
          tokens.push({ text: char, style: segment.style })
        } else {
          buffer += char
        }
      }
      if (buffer !== '') tokens.push({ text: buffer, style: segment.style })
    }
  }
  return tokens
}

/** Wrap styled tokens to `width`, with an indented continuation. */
function wrapTokens(
  prefix: readonly MarkdownSegment[],
  segments: readonly MarkdownSegment[],
  width: number,
  continuationIndent: number,
): MarkdownLine[] {
  const limit = Math.max(1, width)
  const indent = Math.max(0, Math.min(continuationIndent, limit - 1))
  const lines: MarkdownLine[] = []
  let current: MarkdownSegment[] = [...prefix]
  let totalWidth = prefixWidth(prefix)
  let contentWidth = 0

  const nextLine = (): void => {
    lines.push({ segments: trimTrailing(current) })
    current = indent > 0 ? [{ text: ' '.repeat(indent), style: 'text' }] : []
    totalWidth = indent
    contentWidth = 0
  }

  for (const token of tokenize(segments)) {
    const width = stringWidth(token.text)

    if (/^\s+$/.test(token.text)) {
      if (contentWidth === 0) continue
      if (totalWidth + width > limit) {
        nextLine()
        continue
      }
      current.push(token)
      totalWidth += width
      contentWidth += width
      continue
    }

    if (totalWidth + width > limit) {
      if (contentWidth > 0) nextLine()
      if (width > limit - totalWidth) {
        let rest = token.text
        while (rest !== '') {
          const available = limit - totalWidth
          if (available <= 0) {
            nextLine()
            continue
          }
          let chunk = ''
          let used = 0
          for (const char of rest) {
            const charWidth = stringWidth(char)
            if (used + charWidth > available) break
            chunk += char
            used += charWidth
          }
          if (chunk === '') {
            chunk = [...rest][0] ?? ''
            used = stringWidth(chunk)
          }
          current.push({ text: chunk, style: token.style })
          totalWidth += used
          contentWidth += used
          rest = rest.slice(chunk.length)
          if (rest !== '') nextLine()
        }
        continue
      }
    }

    current.push(token)
    totalWidth += width
    contentWidth += width
  }

  lines.push({ segments: trimTrailing(current) })
  return lines
}

function prefixWidth(segments: readonly MarkdownSegment[]): number {
  let width = 0
  for (const segment of segments) width += stringWidth(segment.text)
  return width
}

function trimTrailing(segments: readonly MarkdownSegment[]): MarkdownSegment[] {
  const trimmed = [...segments]
  while (trimmed.length > 0) {
    const last = trimmed[trimmed.length - 1]!
    const text = last.text.replace(/\s+$/, '')
    if (text === '') {
      trimmed.pop()
      continue
    }
    if (text !== last.text) trimmed[trimmed.length - 1] = { text, style: last.style }
    break
  }
  return trimmed
}