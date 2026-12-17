import { describe, expect, it } from 'vitest'
import { mapKey } from '../src/keymap.ts'

describe('keymap', () => {
  it('maps editing keys', () => {
    expect(mapKey({ type: 'text', text: 'a' })).toEqual({ type: 'insert', text: 'a' })
    expect(mapKey({ type: 'enter' })).toEqual({ type: 'submit' })
    expect(mapKey({ type: 'newline' })).toEqual({ type: 'newline' })
    expect(mapKey({ type: 'left' })).toEqual({ type: 'move', delta: -1 })
    expect(mapKey({ type: 'backspace' })).toEqual({ type: 'backspace' })
    expect(mapKey({ type: 'home' })).toEqual({ type: 'home' })
    expect(mapKey({ type: 'click', x: 12, y: 20 })).toEqual({ type: 'click', x: 12, y: 20 })
  })

  it('maps control chords', () => {
    expect(mapKey({ type: 'ctrl', key: 'c' })).toEqual({ type: 'cancel' })
    expect(mapKey({ type: 'ctrl', key: 'd' })).toEqual({ type: 'quit' })
    expect(mapKey({ type: 'ctrl', key: 'l' })).toEqual({ type: 'clear' })
    expect(mapKey({ type: 'ctrl', key: 'g' })).toEqual({ type: 'help' })
    expect(mapKey({ type: 'ctrl', key: 'x' })).toEqual({ type: 'none' })
  })
})
