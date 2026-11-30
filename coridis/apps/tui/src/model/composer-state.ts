/**
 * Composer value and cursor. Cursor movement steps over surrogate pairs so
 * emoji never split, while the stored value stays plain UTF-16 text.
 *
 * @module @coridis/tui-app/model/composer-state
 */

/** Editable composer buffer. */
export interface ComposerState {
  readonly value: string
  readonly cursor: number
}

/** Empty composer with the caret at column zero. */
export const EMPTY_COMPOSER: ComposerState = { value: '', cursor: 0 }

/** Insert text at the caret and place the caret after it. */
export function insertText(state: ComposerState, text: string): ComposerState {
  const cursor = clamp(state.cursor, 0, state.value.length)
  return {
    value: state.value.slice(0, cursor) + text + state.value.slice(cursor),
    cursor: cursor + text.length,
  }
}

/** Delete one code point before the caret. */
export function backspace(state: ComposerState): ComposerState {
  if (state.cursor <= 0) return state
  const start = previousBoundary(state.value, state.cursor)
  return {
    value: state.value.slice(0, start) + state.value.slice(state.cursor),
    cursor: start,
  }
}

/** Delete one code point after the caret. */
export function deleteForward(state: ComposerState): ComposerState {
  if (state.cursor >= state.value.length) return state
  const end = nextBoundary(state.value, state.cursor)
  return {
    value: state.value.slice(0, state.cursor) + state.value.slice(end),
    cursor: state.cursor,
  }
}

/** Move the caret by `delta` code points. */
export function moveCursor(state: ComposerState, delta: number): ComposerState {
  let cursor = state.cursor
  if (delta < 0) {
    for (let step = 0; step < -delta; step++) cursor = previousBoundary(state.value, cursor)
  } else {
    for (let step = 0; step < delta; step++) cursor = nextBoundary(state.value, cursor)
  }
  return { value: state.value, cursor: clamp(cursor, 0, state.value.length) }
}

/** Move to the start of the buffer. */
export function home(state: ComposerState): ComposerState {
  return { value: state.value, cursor: 0 }
}

/** Move to the end of the buffer. */
export function end(state: ComposerState): ComposerState {
  return { value: state.value, cursor: state.value.length }
}

/** Replace the buffer value and place the caret at the end. */
export function setComposer(value: string): ComposerState {
  return { value, cursor: value.length }
}

function previousBoundary(value: string, cursor: number): number {
  if (cursor <= 0) return 0
  let next = cursor - 1
  if (isLowSurrogate(value.charCodeAt(next)) && next > 0 && isHighSurrogate(value.charCodeAt(next - 1))) {
    next--
  }
  return next
}

function nextBoundary(value: string, cursor: number): number {
  if (cursor >= value.length) return value.length
  let next = cursor + 1
  if (isHighSurrogate(value.charCodeAt(cursor)) && next < value.length && isLowSurrogate(value.charCodeAt(next))) {
    next++
  }
  return next
}

function isHighSurrogate(code: number): boolean {
  return code >= 0xd800 && code <= 0xdbff
}

function isLowSurrogate(code: number): boolean {
  return code >= 0xdc00 && code <= 0xdfff
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}
