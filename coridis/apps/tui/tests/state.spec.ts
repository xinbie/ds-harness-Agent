import { describe, expect, it } from 'vitest'
import { initialState, reduce } from '../src/model/app-state.ts'
import {
  backspace,
  deleteForward,
  EMPTY_COMPOSER,
  end,
  home,
  insertText,
  moveCursor,
} from '../src/model/composer-state.ts'
import { statusHints, statusMode, statusRight } from '../src/model/view-model.ts'

describe('composer state', () => {
  it('inserts, moves, and deletes around the caret', () => {
    const value = insertText(EMPTY_COMPOSER, 'hello')
    expect(value).toEqual({ value: 'hello', cursor: 5 })
    expect(insertText(home(value), '> ')).toEqual({ value: '> hello', cursor: 2 })
    expect(moveCursor(value, -2)).toEqual({ value: 'hello', cursor: 3 })
    expect(backspace(value)).toEqual({ value: 'hell', cursor: 4 })
    expect(deleteForward(home(value))).toEqual({ value: 'ello', cursor: 0 })
    expect(end(value).cursor).toBe(5)
  })

  it('steps over surrogate pairs', () => {
    const emoji = insertText(EMPTY_COMPOSER, 'a😀b')
    expect(emoji.cursor).toBe(4)
    expect(backspace(moveCursor(emoji, -1))).toEqual({ value: 'ab', cursor: 1 })
  })
})

describe('app reducer', () => {
  function state() {
    return initialState({
      workspace: '/workspace/bidding',
      model: 'deepseek-chat',
      colorMode: 'truecolor',
    })
  }

  it('submits text, appends entries, and tracks status', () => {
    const submitted = reduce(state(), { type: 'submitted', text: 'hello' })
    expect(submitted.entries).toEqual([{ role: 'user', text: 'hello' }])
    expect(submitted.running).toBe(true)
    expect(submitted.view).toBe('active')

    const withReply = reduce(submitted, {
      type: 'entry',
      entries: [{ role: 'assistant', text: 'hi' }],
    })
    expect(withReply.entries).toHaveLength(2)

    const idle = reduce(withReply, { type: 'agent/status', status: 'idle' })
    expect(idle.running).toBe(false)
  })

  it('shows errors, clears, and toggles help', () => {
    const failed = reduce(state(), { type: 'error', message: 'boom' })
    expect(failed.error).toBe('boom')
    expect(failed.view).toBe('active')

    const helped = reduce({ ...state(), showHelp: true }, { type: 'close-help' })
    expect(helped.showHelp).toBe(false)
    expect(helped.view).toBe('empty')

    const cleared = reduce(failed, { type: 'clear' })
    expect(cleared.entries).toEqual([])
    expect(cleared.error).toBeUndefined()
    expect(cleared.view).toBe('empty')
  })

  it('clamps transcript scrolling and resets it on submit or clear', () => {
    const scrolled = reduce(state(), { type: 'scroll', delta: 3, max: 5 })
    expect(scrolled.scrollOffset).toBe(3)
    expect(reduce(scrolled, { type: 'scroll', delta: 10, max: 5 }).scrollOffset).toBe(5)
    expect(reduce(scrolled, { type: 'scroll', delta: -10, max: 5 }).scrollOffset).toBe(0)
    expect(reduce(scrolled, { type: 'submitted', text: 'next' }).scrollOffset).toBe(0)
    expect(reduce(scrolled, { type: 'clear' }).scrollOffset).toBe(0)
  })

  it('keeps the initial prompt editable', () => {
    const withPrompt = initialState({
      workspace: '/w',
      model: 'm',
      initialPrompt: 'draft',
    })
    expect(withPrompt.composer).toEqual({ value: 'draft', cursor: 5 })
  })
})

describe('view model', () => {
  it('projects the footer strings', () => {
    const state = stateForStatus()
    expect(statusMode(state)).toBe('manual mode')
    expect(statusHints()).toBe('? for shortcuts · ← for agents')
    expect(statusRight(state)).toBe('Auto-updating...')
    expect(statusRight({ ...state, running: true })).toBe('Working…')
    expect(statusRight({ ...state, scrollOffset: 3 })).toBe('↑ 3 lines')
  })
})

function stateForStatus() {
  return initialState({ workspace: '/workspace/bidding', model: 'deepseek-chat' })
}
