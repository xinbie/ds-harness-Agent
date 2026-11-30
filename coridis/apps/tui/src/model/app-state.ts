/**
 * Pure application state and reducer. Side effects (submitting to the agent,
 * quitting the loop) stay in `loop.ts`; this module is directly testable.
 *
 * @module @coridis/tui-app/model/app-state
 */

import type { TranscriptEntry } from '@coridis/tui-components'
import type { ColorMode } from '@coridis/tui-theme'
import {
  backspace,
  deleteForward,
  EMPTY_COMPOSER,
  end,
  home,
  insertText,
  moveCursor,
} from './composer-state.ts'
import type { ComposerState } from './composer-state.ts'

/** Which base screen is painted. */
export type View = 'empty' | 'active'

/** Everything the TUI renders. */
export interface AppState {
  readonly view: View
  readonly composer: ComposerState
  readonly entries: readonly TranscriptEntry[]
  readonly running: boolean
  readonly error: string | undefined
  /** Lines scrolled up from the live bottom; 0 means follow new output. */
  readonly scrollOffset: number
  readonly model: string
  readonly mode: string
  readonly version: string
  readonly effort: string
  readonly billing: string
  readonly workspace: string
  readonly unicode: boolean
  readonly colorMode: ColorMode
  readonly showHelp: boolean
}

/** Inputs for the first frame. */
export interface InitialStateOptions {
  readonly workspace: string
  readonly model: string
  readonly version?: string
  readonly effort?: string
  readonly billing?: string
  readonly unicode?: boolean
  readonly colorMode?: ColorMode
  readonly initialPrompt?: string
  readonly entries?: readonly TranscriptEntry[]
}

/** Build the initial state after a profile boots. */
export function initialState(options: InitialStateOptions): AppState {
  const prompt = options.initialPrompt ?? ''
  const entries = options.entries ?? []
  return {
    view: entries.length === 0 ? 'empty' : 'active',
    composer: prompt === '' ? EMPTY_COMPOSER : { value: prompt, cursor: prompt.length },
    entries,
    running: false,
    error: undefined,
    scrollOffset: 0,
    model: options.model,
    mode: 'manual mode',
    version: options.version ?? '0.0.0',
    effort: options.effort ?? 'medium',
    billing: options.billing ?? 'API Usage Billing',
    workspace: options.workspace,
    unicode: options.unicode ?? true,
    colorMode: options.colorMode ?? '256',
    showHelp: false,
  }
}

/** Actions accepted by {@link reduce}. */
export type AppAction =
  | { readonly type: 'insert'; readonly text: string }
  | { readonly type: 'newline' }
  | { readonly type: 'backspace' }
  | { readonly type: 'delete' }
  | { readonly type: 'move'; readonly delta: number }
  | { readonly type: 'home' }
  | { readonly type: 'end' }
  | { readonly type: 'scroll'; readonly delta: number; readonly max: number }
  | { readonly type: 'submitted'; readonly text: string }
  | { readonly type: 'agent/status'; readonly status: 'idle' | 'running' }
  | { readonly type: 'entry'; readonly entries: readonly TranscriptEntry[] }
  | { readonly type: 'error'; readonly message: string }
  | { readonly type: 'clear' }
  | { readonly type: 'help' }
  | { readonly type: 'close-help' }
  | { readonly type: 'dismiss-error' }

/** Apply one pure state transition. */
export function reduce(state: AppState, action: AppAction): AppState {
  switch (action.type) {
    case 'insert':
      return { ...state, composer: insertText(state.composer, action.text) }
    case 'newline':
      return { ...state, composer: insertText(state.composer, '\n') }
    case 'backspace':
      return { ...state, composer: backspace(state.composer) }
    case 'delete':
      return { ...state, composer: deleteForward(state.composer) }
    case 'move':
      return { ...state, composer: moveCursor(state.composer, action.delta) }
    case 'home':
      return { ...state, composer: home(state.composer) }
    case 'end':
      return { ...state, composer: end(state.composer) }
    case 'scroll':
      return {
        ...state,
        scrollOffset: Math.min(
          Math.max(0, action.max),
          Math.max(0, state.scrollOffset + action.delta),
        ),
      }
    case 'submitted':
      return {
        ...state,
        entries: [...state.entries, { role: 'user', text: action.text }],
        composer: EMPTY_COMPOSER,
        running: true,
        error: undefined,
        scrollOffset: 0,
        view: 'active',
        showHelp: false,
      }
    case 'agent/status':
      return { ...state, running: action.status === 'running' }
    case 'entry':
      return {
        ...state,
        entries: [...state.entries, ...action.entries],
        view: 'active',
        showHelp: false,
      }
    case 'error':
      return {
        ...state,
        error: action.message,
        running: false,
        view: 'active',
        showHelp: false,
      }
    case 'clear':
      return {
        ...state,
        entries: [],
        composer: EMPTY_COMPOSER,
        error: undefined,
        scrollOffset: 0,
        view: 'empty',
      }
    case 'help':
      return { ...state, showHelp: true }
    case 'close-help':
      return { ...state, showHelp: false }
    case 'dismiss-error':
      return { ...state, error: undefined }
  }
}
