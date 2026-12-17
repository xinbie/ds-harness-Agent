/**
 * The interactive event loop. It owns only I/O and effect wiring: terminal
 * input, agent/session subscriptions, and frame scheduling. State transitions
 * stay in the reducer.
 *
 * @module @coridis/tui-app/loop
 */

import type { Context } from '@deepseek-ai/cordis'
import type { TuiRun } from '@coridis/tui'
import { composerLineCount, maxTranscriptScroll, stopButtonRect } from '@coridis/tui-components'
import { InputParser, Renderer, SYNC_END, SYNC_START } from '@coridis/tui-render'
import type { Key } from '@coridis/tui-render'
import { agentStatusAction } from './bindings/agent-events.ts'
import { sessionEventToEntries } from './bindings/session-events.ts'
import { mapKey } from './keymap.ts'
import { reduce } from './model/app-state.ts'
import type { AppState } from './model/app-state.ts'
import type { Terminal } from './terminal.ts'
import { computeChrome } from './views/chrome.ts'
import { drawState } from './views/index.ts'

/** Inputs for one terminal session. */
export interface RunLoopOptions {
  readonly ctx: Context
  readonly run: TuiRun
  readonly terminal: Terminal
  readonly state: AppState
}

/** Run until the user quits. The caller owns profile disposal. */
export async function runLoop(options: RunLoopOptions): Promise<void> {
  const { ctx, run, terminal } = options
  let state = options.state
  const parser = new InputParser()
  const renderer = new Renderer()
  let requestQuit: (() => void) | undefined
  const done = new Promise<void>(resolve => {
    requestQuit = resolve
  })

  const render = (): void => {
    const size = terminal.size
    const frame = renderer.render(
      drawState(size.width, size.height, state, Date.now()),
      state.colorMode,
    )
    if (frame !== '') terminal.write(`${SYNC_START}${frame}${SYNC_END}`)
  }

  const maxScroll = (): number => {
    const size = terminal.size
    const composerLines = composerLineCount(
      state.composer.value,
      Math.max(1, size.width - 6),
      state.composer.cursor,
    )
    const layout = computeChrome(size.width, size.height, composerLines)
    return maxTranscriptScroll(
      state.entries,
      layout.body.width,
      layout.body.height,
      state.running,
      state.unicode,
    )
  }

  const cancelRun = (): void => {
    if (!state.running) return
    run.agent.cancel?.()
    state = reduce(state, {
      type: 'entry',
      entries: [{ role: 'system', text: 'cancelled by user' }],
    })
    render()
  }

  const handle = (key: Key): void => {
    const action = mapKey(key)
    switch (action.type) {
      case 'insert':
        if (action.text === '?' && state.composer.value === '') {
          state = reduce(state, state.showHelp ? { type: 'close-help' } : { type: 'help' })
          render()
          return
        }
        state = reduce(state, action)
        render()
        return
      case 'newline':
      case 'backspace':
      case 'delete':
      case 'move':
      case 'home':
      case 'end':
        state = reduce(state, action)
        render()
        return
      case 'scroll':
        state = reduce(state, { type: 'scroll', delta: action.delta, max: maxScroll() })
        render()
        return
      case 'click': {
        const size = terminal.size
        const composerLines = composerLineCount(
          state.composer.value,
          Math.max(1, size.width - 6),
          state.composer.cursor,
        )
        const layout = computeChrome(size.width, size.height, composerLines)
        const button = stopButtonRect(layout.composer)
        const inside = action.x >= button.x
          && action.x < button.x + button.width
          && action.y === button.y
        if (inside) cancelRun()
        return
      }
      case 'submit': {
        const text = state.composer.value.trim()
        if (text === '') return
        if (state.running) {
          state = reduce(state, { type: 'error', message: 'a turn is still running' })
          render()
          return
        }
        state = reduce(state, { type: 'submitted', text })
        render()
        void run.submit(text)
          .then(() => {
            state = reduce(state, { type: 'agent/status', status: 'idle' })
            render()
          })
          .catch((error: unknown) => {
            state = reduce(state, { type: 'error', message: messageOf(error) })
            render()
          })
        return
      }
      case 'cancel':
        if (state.showHelp) {
          state = reduce(state, { type: 'close-help' })
          render()
          return
        }
        if (state.running) {
          cancelRun()
          return
        }
        requestQuit?.()
        return
      case 'clear':
        state = reduce(state, { type: 'clear' })
        render()
        return
      case 'help':
        state = reduce(state, state.showHelp ? { type: 'close-help' } : { type: 'help' })
        render()
        return
      case 'quit':
        requestQuit?.()
        return
      case 'none':
        return
    }
  }

  const offInput = terminal.onData(chunk => {
    for (const key of parser.feed(chunk)) handle(key)
  })
  const offResize = terminal.onResize(() => {
    state = reduce(state, { type: 'scroll', delta: 0, max: maxScroll() })
    render()
  })
  const offStatus = ctx.on('agent/status', payload => {
    if (payload.agent.id !== run.agent.id) return
    state = reduce(state, agentStatusAction(payload.status))
    render()
  })
  const offSession = ctx.on('session/event', (session, event) => {
    if (session.id !== run.sessionId) return
    if (event.type === 'run/error') {
      state = reduce(state, { type: 'error', message: event.data.message })
    } else {
      const entries = sessionEventToEntries(event)
      if (entries.length > 0) state = reduce(state, { type: 'entry', entries })
    }
    render()
  })

  terminal.start()
  render()
  const tick = setInterval(render, 120)
  tick.unref?.()
  try {
    await done
  } finally {
    clearInterval(tick)
    offInput()
    offResize()
    offStatus()
    offSession()
    terminal.stop()
  }
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
