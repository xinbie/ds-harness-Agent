/**
 * One terminal cell. A double-width character owns its cell plus a
 * `continuation` cell to its right, so buffer coordinates always match
 * terminal columns.
 *
 * @module @coridis/tui-render/cell
 */

import { stylesEqual } from '@coridis/tui-theme'
import type { Rgb, Style } from '@coridis/tui-theme'

/** One screen cell. */
export interface Cell {
  readonly char: string
  readonly fg?: Rgb
  readonly bg?: Rgb
  readonly bold?: boolean
  readonly dim?: boolean
  readonly inverse?: boolean
  /** Placeholder for the second column of a wide character. */
  readonly continuation?: boolean
}

/** A single blank cell with the terminal's default style. */
export const BLANK_CELL: Cell = { char: ' ' }

/** Build a cell from a character and a logical style. */
export function makeCell(char: string, style: Style = {}, continuation = false): Cell {
  return {
    char,
    ...(style.fg === undefined ? {} : { fg: style.fg }),
    ...(style.bg === undefined ? {} : { bg: style.bg }),
    ...(style.bold === true ? { bold: true } : {}),
    ...(style.dim === true ? { dim: true } : {}),
    ...(style.inverse === true ? { inverse: true } : {}),
    ...(continuation ? { continuation: true } : {}),
  }
}

/** Extract the logical style carried by a cell. */
export function cellStyle(cell: Cell): Style {
  return {
    ...(cell.fg === undefined ? {} : { fg: cell.fg }),
    ...(cell.bg === undefined ? {} : { bg: cell.bg }),
    ...(cell.bold === true ? { bold: true } : {}),
    ...(cell.dim === true ? { dim: true } : {}),
    ...(cell.inverse === true ? { inverse: true } : {}),
  }
}

/** Structural cell equality. */
export function cellsEqual(left: Cell, right: Cell): boolean {
  return left.char === right.char
    && Boolean(left.continuation) === Boolean(right.continuation)
    && stylesEqual(cellStyle(left), cellStyle(right))
}
