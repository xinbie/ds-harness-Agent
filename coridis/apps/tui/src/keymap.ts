/**
 * Terminal key → application action. Keeping this table pure makes the
 * interactive contract testable without a PTY.
 *
 * @module @coridis/tui-app/keymap
 */

import type { Key } from '@coridis/tui-render'

/** One intention produced by a key. */
export type Action =
  | { readonly type: 'insert'; readonly text: string }
  | { readonly type: 'newline' }
  | { readonly type: 'submit' }
  | { readonly type: 'backspace' }
  | { readonly type: 'delete' }
  | { readonly type: 'move'; readonly delta: number }
  | { readonly type: 'home' }
  | { readonly type: 'end' }
  | { readonly type: 'scroll'; readonly delta: number }
  | { readonly type: 'cancel' }
  | { readonly type: 'click'; readonly x: number; readonly y: number }
  | { readonly type: 'clear' }
  | { readonly type: 'help' }
  | { readonly type: 'quit' }
  | { readonly type: 'none' }

/** Map one parsed key to an intention. */
export function mapKey(key: Key): Action {
  switch (key.type) {
    case 'click':
      return { type: 'click', x: key.x, y: key.y }
    case 'text':
      return { type: 'insert', text: key.text }
    case 'paste':
      return { type: 'insert', text: key.text }
    case 'enter':
      return { type: 'submit' }
    case 'newline':
      return { type: 'newline' }
    case 'tab':
      return { type: 'insert', text: '  ' }
    case 'backspace':
      return { type: 'backspace' }
    case 'delete':
      return { type: 'delete' }
    case 'left':
      return { type: 'move', delta: -1 }
    case 'right':
      return { type: 'move', delta: 1 }
    case 'home':
      return { type: 'home' }
    case 'end':
      return { type: 'end' }
    case 'escape':
      return { type: 'cancel' }
    case 'scroll':
      return { type: 'scroll', delta: key.delta }
    case 'up':
    case 'down':
      return { type: 'none' }
    case 'ctrl':
      switch (key.key) {
        case 'c':
          return { type: 'cancel' }
        case 'd':
          return { type: 'quit' }
        case 'g':
          return { type: 'help' }
        case 'l':
          return { type: 'clear' }
        default:
          return { type: 'none' }
      }
  }
}
