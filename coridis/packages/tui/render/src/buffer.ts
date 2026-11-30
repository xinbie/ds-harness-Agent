/**
 * A fixed-size grid of cells. Components draw into a buffer with no knowledge
 * of the terminal; the renderer turns it into escape sequences.
 *
 * @module @coridis/tui-render/buffer
 */

import type { Style } from '@coridis/tui-theme'
import { BLANK_CELL, cellStyle, cellsEqual, makeCell } from './cell.ts'
import type { Cell } from './cell.ts'
import type { Rect } from './layout.ts'
import { truncate } from './text.ts'
import { charWidth } from './width.ts'

/** Mutable cell grid. Coordinates are clipped, never wrapped. */
export class CellBuffer {
  readonly width: number
  readonly height: number
  private readonly cells: Cell[]

  constructor(width: number, height: number, fill: Cell = BLANK_CELL) {
    this.width = Math.max(0, Math.floor(width))
    this.height = Math.max(0, Math.floor(height))
    this.cells = new Array<Cell>(this.width * this.height).fill(fill)
  }

  /** Read a cell; out-of-bounds reads are blank. */
  get(x: number, y: number): Cell {
    if (!this.inBounds(x, y)) return BLANK_CELL
    return this.cells[this.index(x, y)] ?? BLANK_CELL
  }

  /** Write one cell, repairing the other half of any wide character. */
  set(x: number, y: number, cell: Cell): void {
    if (!this.inBounds(x, y)) return
    const index = this.index(x, y)
    const existing = this.cells[index] ?? BLANK_CELL

    if (existing.continuation === true && x > 0) {
      const leftIndex = index - 1
      const left = this.cells[leftIndex]
      if (left !== undefined && charWidth(left.char) === 2) {
        this.cells[leftIndex] = makeCell(' ', cellStyle(left))
      }
    }
    if (charWidth(existing.char) === 2 && x + 1 < this.width) {
      this.cells[index + 1] = makeCell(' ', cellStyle(existing))
    }
    this.cells[index] = cell
  }

  /** Fill a rectangle with one cell. */
  fill(area: Rect, cell: Cell): void {
    const x0 = Math.max(0, area.x)
    const y0 = Math.max(0, area.y)
    const x1 = Math.min(this.width, area.x + area.width)
    const y1 = Math.min(this.height, area.y + area.height)
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) this.set(x, y, cell)
    }
  }

  /** Replace every cell, preserving dimensions. */
  clear(style: Style = {}): void {
    this.cells.fill(makeCell(' ', style))
  }

  /**
   * Write styled text at `(x, y)`. Newlines move to the next row at the same
   * starting column. Returns the next free column.
   */
  write(x: number, y: number, text: string, style: Style = {}): number {
    let column = x
    let row = y
    for (const char of text) {
      if (char === '\n') {
        row++
        column = x
        continue
      }
      const width = charWidth(char)
      if (width === 0) continue
      if (column + width > this.width) break
      if (row < 0 || row >= this.height) {
        column += width
        continue
      }
      this.set(column, row, makeCell(char, style))
      if (width === 2) {
        const continuationIndex = this.index(column + 1, row)
        const replaced = this.cells[continuationIndex]
        if (replaced !== undefined && charWidth(replaced.char) === 2 && column + 2 < this.width) {
          this.cells[continuationIndex + 1] = makeCell(' ', cellStyle(replaced))
        }
        this.cells[continuationIndex] = makeCell('', style, true)
      }
      column += width
    }
    return column
  }

  /** Write text clipped to `maxWidth` columns. */
  writeClipped(x: number, y: number, maxWidth: number, text: string, style: Style = {}): void {
    this.write(x, y, truncate(text, maxWidth), style)
  }

  /** Draw a horizontal run of one character. */
  drawHorizontal(y: number, x: number, width: number, char: string, style: Style = {}): void {
    if (y < 0 || y >= this.height) return
    for (let offset = 0; offset < width; offset++) {
      this.set(x + offset, y, makeCell(char, style))
    }
  }

  /** The visible text of every row, without ANSI escapes. */
  toLines(): string[] {
    const lines: string[] = []
    for (let y = 0; y < this.height; y++) {
      let line = ''
      for (let x = 0; x < this.width; x++) {
        const cell = this.get(x, y)
        if (cell.continuation === true) continue
        line += cell.char === '' ? ' ' : cell.char
      }
      lines.push(line)
    }
    return lines
  }

  /** True when two rows contain identical cells. */
  rowEquals(other: CellBuffer, y: number): boolean {
    if (this.width !== other.width) return false
    for (let x = 0; x < this.width; x++) {
      if (!cellsEqual(this.get(x, y), other.get(x, y))) return false
    }
    return true
  }

  /** Deep copy; the renderer keeps the previous frame this way. */
  clone(): CellBuffer {
    const copy = new CellBuffer(this.width, this.height)
    for (let index = 0; index < this.cells.length; index++) {
      const cell = this.cells[index]
      if (cell !== undefined) copy.cells[index] = cell
    }
    return copy
  }

  private inBounds(x: number, y: number): boolean {
    return x >= 0 && x < this.width && y >= 0 && y < this.height
  }

  private index(x: number, y: number): number {
    return y * this.width + x
  }
}
