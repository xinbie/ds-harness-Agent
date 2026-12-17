/**
 * Incremental input parser. It turns raw terminal chunks into logical keys and
 * keeps incomplete escape sequences buffered across reads.
 *
 * @module @coridis/tui-render/input
 */

/** One logical key. */
export type Key =
  | { readonly type: 'text'; readonly text: string }
  | { readonly type: 'enter' }
  | { readonly type: 'newline' }
  | { readonly type: 'tab' }
  | { readonly type: 'backspace' }
  | { readonly type: 'delete' }
  | { readonly type: 'escape' }
  | { readonly type: 'up' }
  | { readonly type: 'down' }
  | { readonly type: 'left' }
  | { readonly type: 'right' }
  | { readonly type: 'home' }
  | { readonly type: 'end' }
  | { readonly type: 'ctrl'; readonly key: string }
  | { readonly type: 'paste'; readonly text: string }
  | { readonly type: 'scroll'; readonly delta: number }
  | { readonly type: 'click'; readonly x: number; readonly y: number }

const PASTE_START = '\x1b[200~'
const PASTE_END = '\x1b[201~'
const WHEEL_UP = 64
const WHEEL_DOWN = 65
const SCROLL_LINES = 3

const CSI_KEYS: Readonly<Record<string, Key>> = {
  A: { type: 'up' },
  B: { type: 'down' },
  C: { type: 'right' },
  D: { type: 'left' },
  H: { type: 'home' },
  F: { type: 'end' },
  '1~': { type: 'home' },
  '3~': { type: 'delete' },
  '4~': { type: 'end' },
  '7~': { type: 'home' },
  '8~': { type: 'end' },
}

/** Stateful parser; safe to feed arbitrary-sized chunks. */
export class InputParser {
  private buffer = ''

  /** Parse as many complete keys as the buffered input allows. */
  feed(chunk: string): Key[] {
    this.buffer += chunk
    const keys: Key[] = []
    for (;;) {
      const consumed = this.parseOne(keys)
      if (consumed === 0) break
      this.buffer = this.buffer.slice(consumed)
    }
    return keys
  }

  private parseOne(keys: Key[]): number {
    const input = this.buffer
    if (input === '') return 0

    if (input.startsWith(PASTE_START)) {
      const end = input.indexOf(PASTE_END, PASTE_START.length)
      if (end === -1) return 0
      keys.push({ type: 'paste', text: input.slice(PASTE_START.length, end) })
      return end + PASTE_END.length
    }

    if (input.startsWith('\x1b[13;2u')) {
      keys.push({ type: 'newline' })
      return 7
    }

    // SGR mouse reporting (1006). Wheel up/down are buttons 64/65; modifier
    // bits are masked off so Shift/Ctrl-wheel still scrolls.
    if (input.startsWith('\x1b[<')) {
      const match = /^\x1b\[<(\d+);(\d+);(\d+)([Mm])/.exec(input)
      if (match === null) {
        const end = input.search(/[Mm]/)
        return end === -1 ? 0 : end + 1
      }
      const button = Number(match[1]) & 0b11000011
      if (match[4] === 'M') {
        if (button === WHEEL_UP) keys.push({ type: 'scroll', delta: SCROLL_LINES })
        else if (button === WHEEL_DOWN) keys.push({ type: 'scroll', delta: -SCROLL_LINES })
        else if (button === 0) {
          keys.push({ type: 'click', x: Number(match[2]) - 1, y: Number(match[3]) - 1 })
        }
      }
      return match[0].length
    }

    // X10 mouse reporting (1000): ESC [ M followed by three bytes. Terminals
    // that do not support 1006 still fall back to this form.
    if (input.startsWith('\x1b[M')) {
      if (input.length < 6) return 0
      const button = (input.charCodeAt(3) - 32) & 0b11000011
      if (button === WHEEL_UP) keys.push({ type: 'scroll', delta: SCROLL_LINES })
      else if (button === WHEEL_DOWN) keys.push({ type: 'scroll', delta: -SCROLL_LINES })
      else if (button === 0) {
        keys.push({ type: 'click', x: input.charCodeAt(4) - 33, y: input.charCodeAt(5) - 33 })
      }
      return 6
    }

    if (input.startsWith('\x1b\r')) {
      keys.push({ type: 'newline' })
      return 2
    }

    if (input.startsWith('\x1b[')) {
      const match = /^\x1b\[([0-9;?]*)([A-Za-z~])/.exec(input)
      if (match === null) return input.length >= 8 ? this.consumeEscape(keys) : 0
      const params = match[1] ?? ''
      const final = match[2] ?? ''

      // xterm modifyOtherKeys form: CSI 27;2;13~ is Shift+Enter.
      if (final === '~' && /^27;[2-8];13$/.test(params)) {
        keys.push({ type: 'newline' })
        return match[0].length
      }

      // Kitty keyboard protocol form: CSI 13u is Enter, CSI 13;2u is Shift+Enter.
      if (final === 'u') {
        const [codeText, modifierText] = params.split(';')
        const code = Number(codeText)
        if (code === 13) {
          keys.push({ type: modifierText === '2' ? 'newline' : 'enter' })
        } else if (Number.isInteger(code) && code >= 32 && code <= 0x10ffff) {
          keys.push({ type: 'text', text: String.fromCodePoint(code) })
        }
        return match[0].length
      }

      const key = CSI_KEYS[`${params}${final}`] ?? CSI_KEYS[final]
      if (key !== undefined) keys.push(key)
      return match[0].length
    }

    if (input.startsWith('\x1b')) return this.consumeEscape(keys)

    const char = input[0] ?? ''
    const code = char.charCodeAt(0)

    if (char === '\r') {
      keys.push({ type: 'enter' })
      return 1
    }
    if (char === '\n') {
      keys.push({ type: 'newline' })
      return 1
    }
    if (char === '\t') {
      keys.push({ type: 'tab' })
      return 1
    }
    if (char === '\x7f' || char === '\b') {
      keys.push({ type: 'backspace' })
      return 1
    }
    if (code < 32) {
      keys.push({ type: 'ctrl', key: String.fromCharCode(code + 96) })
      return 1
    }

    let end = 1
    while (end < input.length) {
      const next = input.charCodeAt(end)
      if (next < 32 || input[end] === '\x1b') break
      end++
    }
    keys.push({ type: 'text', text: input.slice(0, end) })
    return end
  }

  private consumeEscape(keys: Key[]): number {
    keys.push({ type: 'escape' })
    return 1
  }
}
