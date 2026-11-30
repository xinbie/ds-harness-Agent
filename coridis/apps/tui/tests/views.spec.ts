import { describe, expect, it } from 'vitest'
import { initialState, reduce } from '../src/model/app-state.ts'
import { drawState } from '../src/views/index.ts'

function emptyState() {
  return initialState({
    workspace: '/workspace/bidding',
    model: 'deepseek-chat',
    colorMode: 'mono',
  })
}

function text(width: number, height: number, state: ReturnType<typeof emptyState>): string {
  return drawState(width, height, state).toLines().join('\n')
}

describe('views', () => {
  it('draws the banner, top prompt, and footer on an empty session', () => {
    const screen = text(100, 30, emptyState())
    expect(screen).toContain('▄')
    expect(screen).toContain('coridis v0.0.0')
    expect(screen).toContain('deepseek-chat with medium effort · API Usage Billing')
    expect(screen).toContain('/workspace/bidding')
    expect(screen).toContain('─'.repeat(100))
    expect(screen).toContain('> █')
    expect(screen).toContain('▐M▌')
    expect(screen).toContain('manual mode on')
    expect(screen).toContain('? for shortcuts · ← for agents')
    expect(screen).toContain('Auto-updating...')
    expect(screen).not.toContain('WORKSPACES')
    expect(screen).not.toContain('Into the Unknown')
  })

  it('draws the prompt first, then the active transcript', () => {
    let state = reduce(emptyState(), { type: 'insert', text: 'hello' })
    state = reduce(state, { type: 'submitted', text: 'hello' })
    state = reduce(state, { type: 'entry', entries: [{ role: 'assistant', text: 'hi there' }] })
    const screen = text(100, 30, state)
    expect(screen).toContain('> hello')
    expect(screen).toContain('hi there')
    expect(screen).toContain('> █')
    expect(screen).not.toContain('Into the Unknown')
  })

  it('draws an error on the last transcript row', () => {
    let state = reduce(emptyState(), { type: 'submitted', text: 'hello' })
    state = reduce(state, { type: 'error', message: 'boom' })
    const screen = text(100, 30, state)
    expect(screen).toContain('✗ boom')
  })

  it('overlays the help card', () => {
    const state = reduce(emptyState(), { type: 'help' })
    const screen = text(100, 30, state)
    expect(screen).toContain('Keys')
    expect(screen).toContain('Ctrl+G')
    expect(screen).toContain('toggle help')
    expect(screen).toContain('shortcuts when the prompt is empty')
  })

  it('hides the wordmark but keeps the shell on narrow screens', () => {
    const screenText = text(40, 20, emptyState())
    expect(screenText).toContain('coridis v0.0.0')
    expect(screenText).not.toContain('▄')
    expect(screenText).toContain('> █')
    expect(screenText).toContain('manual mode on')
    expect(screenText).toContain('Auto-updating...')
    expect(screenText).not.toContain('WORKSPACES')
  })
})
