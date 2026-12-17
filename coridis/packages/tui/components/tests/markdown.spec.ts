import { describe, expect, it } from 'vitest'
import { parseInline, renderMarkdown } from '../src/markdown.ts'

function plain(lines: ReturnType<typeof renderMarkdown>): string[] {
  return lines.map(line => line.segments.map(segment => segment.text).join(''))
}

describe('renderMarkdown blocks', () => {
  it('strips heading markers and tags the style', () => {
    const lines = renderMarkdown('# Title\n\n## Section', 40)
    expect(plain(lines)).toEqual(['Title', '', 'Section'])
    expect(lines[0]?.segments[0]?.style).toBe('heading')
  })

  it('renders fenced code verbatim with the code style', () => {
    const lines = renderMarkdown('before\n```ts\nconst a = 1 **not bold**\n```\nafter', 40)
    const code = lines.find(line =>
      line.segments.map(segment => segment.text).join('').includes('const a'),
    )
    expect(code?.segments.every(segment => segment.style === 'code')).toBe(true)
    expect(plain(lines)).toContain(' const a = 1 **not bold**')
  })

  it('renders lists, quotes, and rules', () => {
    const lines = renderMarkdown('- one\n- two\n\n> note\n\n---', 40)
    expect(plain(lines)[0]).toBe('- one')
    expect(lines[0]?.segments[0]?.style).toBe('marker')
    expect(plain(lines)).toContain('│ note')
    expect(lines.some(line => line.rule === true)).toBe(true)
  })

  it('collapses repeated blank lines and trims trailing blanks', () => {
    const lines = renderMarkdown('a\n\n\n\nb\n\n', 40)
    expect(plain(lines)).toEqual(['a', '', 'b'])
  })

  it('wraps CJK by display width', () => {
    expect(plain(renderMarkdown('中文中文中文', 4))).toEqual(['中文', '中文', '中文'])
  })

  it('wraps latin text at spaces and indents continuations', () => {
    const lines = renderMarkdown('word word word word', 9)
    expect(plain(lines)).toEqual(['word word', 'word word'])
  })
})

describe('parseInline', () => {
  it('parses bold, italic, code, and links', () => {
    const segments = parseInline('**bold** *it* `code` [site](https://example.com)')
    expect(segments.map(segment => segment.style)).toEqual([
      'bold',
      'text',
      'italic',
      'text',
      'code',
      'text',
      'link',
      'url',
    ])
    expect(segments.map(segment => segment.text).join('')).toBe(
      'bold it code site (https://example.com)',
    )
  })

  it('autolinks bare URLs', () => {
    expect(parseInline('see https://example.com/docs now')).toEqual([
      { text: 'see ', style: 'text' },
      { text: 'https://example.com/docs', style: 'link' },
      { text: ' now', style: 'text' },
    ])
  })

  it('keeps unmatched markers literal', () => {
    expect(parseInline('2 * 3 and a_b')).toEqual([{ text: '2 * 3 and a_b', style: 'text' }])
  })
})