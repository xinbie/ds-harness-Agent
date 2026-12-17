import { describe, expect, it } from 'vitest'
import { theme } from '@coridis/tui-theme'
import { CellBuffer } from '../src/buffer.ts'
import { InputParser } from '../src/input.ts'
import { centerRect, inset, rect, splitColumns, splitRows } from '../src/layout.ts'
import { Renderer, renderRow } from '../src/renderer.ts'
import { padTo, truncate, wrapText } from '../src/text.ts'
import { charWidth, stringWidth } from '../src/width.ts'

describe('display width', () => {
  it('counts ASCII, CJK, and combining marks', () => {
    expect(charWidth('a')).toBe(1)
    expect(charWidth('中')).toBe(2)
    expect(charWidth('́')).toBe(0)
    expect(stringWidth('a中')).toBe(3)
  })
})

describe('text helpers', () => {
  it('truncates with an ellipsis at display width', () => {
    expect(truncate('abcdef', 4)).toBe('abc…')
    expect(truncate('中文字', 5)).toBe('中文…')
    expect(truncate('abc', 3)).toBe('abc')
    expect(truncate('abc', 0)).toBe('')
  })

  it('wraps at words and hard-breaks long words', () => {
    expect(wrapText('hello world', 7)).toEqual(['hello', 'world'])
    expect(wrapText('abcdefgh', 4)).toEqual(['abcd', 'efgh'])
    expect(wrapText('a\n\nb', 10)).toEqual(['a', '', 'b'])
  })

  it('pads by display width', () => {
    expect(padTo('中', 4)).toBe('中  ')
  })
})

describe('layout', () => {
  it('insets and splits rectangles', () => {
    expect(inset(rect(0, 0, 10, 6), 1)).toEqual({ x: 1, y: 1, width: 8, height: 4 })
    expect(splitRows(rect(0, 0, 10, 6), [1, 'fill', 1])).toEqual([
      { x: 0, y: 0, width: 10, height: 1 },
      { x: 0, y: 1, width: 10, height: 4 },
      { x: 0, y: 5, width: 10, height: 1 },
    ])
    expect(splitColumns(rect(0, 0, 10, 2), [3, 'fill'])).toEqual([
      { x: 0, y: 0, width: 3, height: 2 },
      { x: 3, y: 0, width: 7, height: 2 },
    ])
    expect(centerRect(rect(0, 0, 10, 6), 4, 2)).toEqual({ x: 3, y: 2, width: 4, height: 2 })
  })
})

describe('cell buffer', () => {
  it('writes text and wide characters without losing columns', () => {
    const buffer = new CellBuffer(10, 2)
    buffer.write(0, 0, 'a中b')
    expect(buffer.toLines()[0]?.trimEnd()).toBe('a中b')
    expect(buffer.get(1, 0).char).toBe('中')
    expect(buffer.get(2, 0).continuation).toBe(true)
  })

  it('fills a rectangle and clones independently', () => {
    const buffer = new CellBuffer(4, 2)
    buffer.fill(rect(0, 0, 2, 1), { char: '#' })
    const copy = buffer.clone()
    buffer.write(0, 0, 'x')
    expect(copy.toLines()[0]).toBe('##  ')
    expect(buffer.toLines()[0]).toBe('x#  ')
  })
})

describe('renderer', () => {
  it('emits truecolor SGR and resets each row', () => {
    const buffer = new CellBuffer(3, 1)
    buffer.write(0, 0, 'hi', { fg: theme.textPrimary.rgb, bg: theme.bgBase.rgb })
    const row = renderRow(buffer, 0, 'truecolor')
    const { r, g, b } = theme.textPrimary.rgb
    const bg = theme.bgBase.rgb
    expect(row).toContain(`\x1b[38;2;${r};${g};${b}m`)
    expect(row).toContain(`\x1b[48;2;${bg.r};${bg.g};${bg.b}m`)
    expect(row.endsWith('\x1b[0m')).toBe(true)
  })

  it('repaints fully first, then only changed rows', () => {
    const renderer = new Renderer()
    const first = new CellBuffer(4, 2)
    const second = new CellBuffer(4, 2)
    second.write(0, 1, 'ok')
    expect(renderer.render(first, 'mono')).toContain('\x1b[2J')
    const diff = renderer.render(second, 'mono')
    expect(diff).toContain('\x1b[2;1H')
    expect(diff).not.toContain('\x1b[1;1H')
  })
})

describe('input parser', () => {
  it('parses text, arrows, control keys, and paste', () => {
    const parser = new InputParser()
    expect(parser.feed('ab')).toEqual([{ type: 'text', text: 'ab' }])
    expect(parser.feed('\x1b[A\x1b[B')).toEqual([{ type: 'up' }, { type: 'down' }])
    expect(parser.feed('\x03')).toEqual([{ type: 'ctrl', key: 'c' }])
    expect(parser.feed('\r')).toEqual([{ type: 'enter' }])
    expect(parser.feed('\n')).toEqual([{ type: 'newline' }])
    expect(parser.feed('\x1b[200~a\nb\x1b[201~')).toEqual([{ type: 'paste', text: 'a\nb' }])
  })

  it('buffers an incomplete escape sequence', () => {
    const parser = new InputParser()
    expect(parser.feed('\x1b[200~hel')).toEqual([])
    expect(parser.feed('lo\x1b[201~')).toEqual([{ type: 'paste', text: 'hello' }])
  })

  it('maps shift-enter variants to newline', () => {
    const parser = new InputParser()
    expect(parser.feed('\x1b[13;2u')).toEqual([{ type: 'newline' }])
    expect(parser.feed('\x1b[27;2;13~')).toEqual([{ type: 'newline' }])
    expect(parser.feed('\x1b[13u')).toEqual([{ type: 'enter' }])
  })

  it('maps SGR and X10 wheel events to scroll actions', () => {
    const parser = new InputParser()
    expect(parser.feed('\x1b[<64;10;5M')).toEqual([{ type: 'scroll', delta: 3 }])
    expect(parser.feed('\x1b[<65;10;5M')).toEqual([{ type: 'scroll', delta: -3 }])
    expect(parser.feed('\x1b[<68;10;5M')).toEqual([{ type: 'scroll', delta: 3 }])
    expect(parser.feed('\x1b[M\x60!!')).toEqual([{ type: 'scroll', delta: 3 }])
    expect(parser.feed('\x1b[<0;10;5M')).toEqual([{ type: 'click', x: 9, y: 4 }])
    expect(parser.feed('\x1b[M *%')).toEqual([{ type: 'click', x: 9, y: 4 }])
    expect(parser.feed('\x1b[<0;10;5m')).toEqual([])
    expect(parser.feed('\x1b[M\x61!!')).toEqual([{ type: 'scroll', delta: -3 }])
  })

  it('buffers an incomplete SGR wheel event', () => {
    const parser = new InputParser()
    expect(parser.feed('\x1b[<64;10')).toEqual([])
    expect(parser.feed(';5M')).toEqual([{ type: 'scroll', delta: 3 }])
  })
})
