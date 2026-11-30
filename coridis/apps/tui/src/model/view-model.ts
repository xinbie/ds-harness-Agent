/**
 * Small projections from app state to the banner and footer strings.
 *
 * @module @coridis/tui-app/model/view-model
 */

import type { AppState } from './app-state.ts'

/** Footer mode label, before the trailing `on`. */
export function statusMode(state: AppState): string {
  return state.mode
}

/** Footer shortcut hints. */
export function statusHints(): string {
  return '? for shortcuts · ← for agents'
}

/** Right-aligned footer text. */
export function statusRight(state: AppState): string {
  if (state.scrollOffset > 0) return `↑ ${state.scrollOffset} lines`
  return state.running ? 'Working…' : 'Auto-updating...'
}
