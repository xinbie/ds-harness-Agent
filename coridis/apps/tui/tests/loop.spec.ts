import { Context } from '@deepseek-ai/cordis'
import { describe, expect, it, vi } from 'vitest'
import type { Agent } from '@coridis/agent'
import type { TuiRun } from '@coridis/tui'
import { runLoop } from '../src/loop.ts'
import { computeChrome } from '../src/views/chrome.ts'
import { stopButtonRect } from '@coridis/tui-components'
import { initialState } from '../src/model/app-state.ts'
import type { Terminal, TerminalSize } from '../src/terminal.ts'

class FakeTerminal {
  size: TerminalSize = { width: 80, height: 24 }
  output = ''
  private readonly data = new Set<(chunk: string) => void>()

  start(): void {}
  stop(): void {}
  write(text: string): void { this.output += text }
  onData(listener: (chunk: string) => void): () => void {
    this.data.add(listener)
    return () => this.data.delete(listener)
  }
  onResize(): () => void { return () => {} }
  emit(chunk: string): void {
    for (const listener of this.data) listener(chunk)
  }
}

function plain(text: string): string {
  return text.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '')
}

function fakeRun(
  submit: (task: string) => Promise<void>,
  onCancel: () => void = () => {},
): TuiRun {
  const agent: Agent = {
    id: 'agent-1',
    sessionId: 'session-1',
    status: 'idle',
    followup: () => {},
    whenIdle: async () => {},
    cancel: onCancel,
    lastError: undefined,
  }
  return {
    agent,
    sessionId: agent.sessionId,
    submit,
    dispose: async () => {},
  }
}

describe('terminal loop', () => {
  it('renders, submits the composer, and quits on Ctrl+D', async () => {
    const terminal = new FakeTerminal()
    const submitted: string[] = []
    const run = fakeRun(async task => { submitted.push(task) })
    const loop = runLoop({
      ctx: new Context(),
      run,
      terminal: terminal as unknown as Terminal,
      state: initialState({ workspace: '/w/bidding', model: 'deepseek-chat', colorMode: 'mono' }),
    })

    expect(terminal.output).toContain('coridis v0.0.0')
    expect(terminal.output).toContain('manual mode on')
    terminal.emit('hello\r')
    await Promise.resolve()
    expect(submitted).toEqual(['hello'])

    terminal.emit('\x04')
    await loop
    expect(plain(terminal.output)).toContain('> hello')
  })

  it('opens help with ? and closes it with Esc instead of quitting', async () => {
    const terminal = new FakeTerminal()
    const run = fakeRun(async () => {})
    const loop = runLoop({
      ctx: new Context(),
      run,
      terminal: terminal as unknown as Terminal,
      state: initialState({ workspace: '/w', model: 'm', colorMode: 'mono' }),
    })

    terminal.emit('?')
    await Promise.resolve()
    expect(terminal.output).toContain('Keys')

    const mark = terminal.output.length
    terminal.emit('\x1b')
    await Promise.resolve()
    expect(terminal.output.slice(mark)).not.toContain('Keys')

    terminal.emit('?')
    await Promise.resolve()
    expect(terminal.output.slice(mark)).toContain('Keys')

    terminal.emit('\x04')
    await loop
  })

  it('stops the running turn when Ctrl+C is pressed', async () => {
    const terminal = new FakeTerminal()
    let finish: (() => void) | undefined
    const cancelled = vi.fn()
    const run = fakeRun(
      () => new Promise<void>(resolve => { finish = resolve }),
      cancelled,
    )
    const loop = runLoop({
      ctx: new Context(),
      run,
      terminal: terminal as unknown as Terminal,
      state: initialState({ workspace: '/w', model: 'm', colorMode: 'mono' }),
    })

    terminal.emit('task\r')
    await Promise.resolve()
    terminal.emit('\x03')
    await Promise.resolve()
    expect(cancelled).toHaveBeenCalledTimes(1)
    expect(plain(terminal.output)).toContain('cancelled by user')

    finish?.()
    terminal.emit('\x04')
    await loop
  })

  it('stops the running turn when the Stop button is clicked', async () => {
    const terminal = new FakeTerminal()
    let finish: (() => void) | undefined
    const cancelled = vi.fn()
    const run = fakeRun(
      () => new Promise<void>(resolve => { finish = resolve }),
      cancelled,
    )
    const loop = runLoop({
      ctx: new Context(),
      run,
      terminal: terminal as unknown as Terminal,
      state: initialState({ workspace: '/w', model: 'm', colorMode: 'mono' }),
    })

    terminal.emit('task\r')
    await Promise.resolve()

    const layout = computeChrome(terminal.size.width, terminal.size.height, 1)
    const button = stopButtonRect(layout.composer)
    const x = button.x + 2
    const y = button.y + 1
    terminal.emit(`\x1b[<0;${x};${y}M`)
    await Promise.resolve()
    expect(cancelled).toHaveBeenCalledTimes(1)
    expect(plain(terminal.output)).toContain('cancelled by user')

    finish?.()
    terminal.emit('\x04')
    await loop
  })

  it('scrolls the transcript with the mouse wheel', async () => {
    const terminal = new FakeTerminal()
    const run = fakeRun(async () => {})
    const entries = Array.from({ length: 10 }, (_, index) => ({
      role: 'assistant' as const,
      text: `message ${index}`,
    }))
    const loop = runLoop({
      ctx: new Context(),
      run,
      terminal: terminal as unknown as Terminal,
      state: initialState({
        workspace: '/w',
        model: 'm',
        colorMode: 'mono',
        entries,
      }),
    })

    terminal.emit('\x1b[<64;10;5M')
    await Promise.resolve()
    expect(plain(terminal.output)).toContain('↑ 3 lines')

    const mark = terminal.output.length
    terminal.emit('\x1b[<65;10;5M')
    await Promise.resolve()
    expect(plain(terminal.output.slice(mark))).toContain('Auto-updating...')

    terminal.emit('\x04')
    await loop
  })

  it('renders tool calls and results from the active session', async () => {
    const ctx = new Context()
    const terminal = new FakeTerminal()
    const run = fakeRun(async () => {})
    const loop = runLoop({
      ctx,
      run,
      terminal: terminal as unknown as Terminal,
      state: initialState({ workspace: '/w', model: 'm', colorMode: 'mono' }),
    })

    const session = {
      id: run.sessionId,
      header: { id: run.sessionId, createdAt: '' },
      events: [],
      append: () => 0,
    }
    ctx.emit('session/event', session, {
      type: 'tool/call',
      seq: 0,
      data: { callId: 'call-1', name: 'web_search', arguments: '{"query":"cordis"}' },
    })
    ctx.emit('session/event', session, {
      type: 'tool/result',
      seq: 1,
      data: { callId: 'call-1', name: 'web_search', content: '1. Cordis docs', isError: false },
    })
    await Promise.resolve()

    const output = plain(terminal.output)
    expect(output).toContain('▸ web_search {"query":"cordis"}')
    expect(output).toContain('▸ web_search → 1. Cordis docs')

    terminal.emit('\x04')
    await loop
  })

  it('appends session events from the active run only', async () => {
    const ctx = new Context()
    const terminal = new FakeTerminal()
    const run = fakeRun(async () => {})
    const loop = runLoop({
      ctx,
      run,
      terminal: terminal as unknown as Terminal,
      state: initialState({ workspace: '/w', model: 'm', colorMode: 'mono' }),
    })

    const other = {
      id: 'other',
      header: { id: 'other', createdAt: '' },
      events: [],
      append: () => 0,
    }
    ctx.emit('session/event', other, {
      type: 'assistant/message',
      seq: 0,
      data: { text: 'ignored', toolCalls: [] },
    })
    await Promise.resolve()
    expect(terminal.output).not.toContain('ignored')

    terminal.emit('\x04')
    await loop
  })
})
