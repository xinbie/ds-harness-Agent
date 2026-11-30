/**
 * Terminal control sequences used by the app's Terminal wrapper.
 *
 * @module @coridis/tui-render/screen
 */

export const ENTER_ALT_SCREEN = '\x1b[?1049h'
export const LEAVE_ALT_SCREEN = '\x1b[?1049l'
export const HIDE_CURSOR = '\x1b[?25l'
export const SHOW_CURSOR = '\x1b[?25h'
export const CLEAR_SCREEN = '\x1b[2J\x1b[H'
export const SYNC_START = '\x1b[?2026h'
export const SYNC_END = '\x1b[?2026l'
export const ENABLE_MOUSE = '\x1b[?1000h\x1b[?1006h'
export const DISABLE_MOUSE = '\x1b[?1000l\x1b[?1006l'

/** Position the cursor at a 1-based row and column. */
export function cursorTo(row: number, column: number): string {
  return `\x1b[${Math.max(1, row)};${Math.max(1, column)}H`
}
