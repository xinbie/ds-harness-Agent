/**
 * ANSI frame encoder. The first frame (and any resize) is a full repaint;
 * later frames rewrite only the rows whose cells changed.
 *
 * @module @coridis/tui-render/renderer
 */

import { RESET, sgr, stylesEqual } from '@coridis/tui-theme'
import type { ColorMode, Style } from '@coridis/tui-theme'
import { CellBuffer } from './buffer.ts'
import { cellStyle } from './cell.ts'
import type { Cell } from './cell.ts'

const EMPTY_STYLE: Style = {}

/** Encode one styled row, ending with a reset. */
export function renderRow(buffer: CellBuffer, y: number, mode: ColorMode): string {
  let out = RESET
  let current: Style = EMPTY_STYLE
  for (let x = 0; x < buffer.width; x++) {
    const cell: Cell = buffer.get(x, y)
    if (cell.continuation === true) continue
    const style = cellStyle(cell)
    if (!stylesEqual(style, current)) {
      out += `${RESET}${sgr(style, mode)}`
      current = style
    }
    out += cell.char === '' ? ' ' : cell.char
  }
  return `${out}${RESET}`
}

/** Encode a complete frame, home the cursor, and clear the remainder. */
export function renderFrame(buffer: CellBuffer, mode: ColorMode): string {
  const rows: string[] = []
  for (let y = 0; y < buffer.height; y++) rows.push(renderRow(buffer, y, mode))
  return `\x1b[H${rows.join('\r\n')}\x1b[J`
}

function cursorTo(row: number, column: number): string {
  return `\x1b[${row};${column}H`
}

/** Stateful frame renderer used by the app loop. */
export class Renderer {
  private previous: CellBuffer | undefined

  /** Encode the next frame as a full repaint or a row diff. */
  render(next: CellBuffer, mode: ColorMode): string {
    const previous = this.previous
    if (
      previous === undefined
      || previous.width !== next.width
      || previous.height !== next.height
    ) {
      this.previous = next.clone()
      return `\x1b[2J${renderFrame(next, mode)}`
    }

    let out = ''
    for (let y = 0; y < next.height; y++) {
      if (previous.rowEquals(next, y)) continue
      out += cursorTo(y + 1, 1) + renderRow(next, y, mode)
    }
    this.previous = next.clone()
    return out
  }

  /** Forget the previous frame, forcing a full repaint next time. */
  reset(): void {
    this.previous = undefined
  }
}
