/**
 * Active-session screen: the prompt stays at the top of the panel, scrollback
 * grows below it, and the footer remains fixed.
 *
 * @module @coridis/tui-app/views/active-session
 */

import { COMPOSER_EXTRA_ROWS, drawComposer, drawTranscript } from '@coridis/tui-components'
import type { CellBuffer } from '@coridis/tui-render'
import type { AppState } from '../model/app-state.ts'
import { drawChrome } from './chrome.ts'
import type { ChromeLayout } from './chrome.ts'
import { drawErrorLine } from './error-line.ts'

/** Draw the conversation state. */
export function drawActiveSession(
  buffer: CellBuffer,
  layout: ChromeLayout,
  state: AppState,
  now = 0,
): void {
  drawChrome(buffer, layout, state, now)

  drawTranscript(buffer, layout.body, state.entries, state.running, state.unicode, state.scrollOffset)

  if (state.error !== undefined) {
    drawErrorLine(buffer, layout.body, state.error, state.unicode)
  }

  drawComposer(buffer, layout.composer, {
    value: state.composer.value,
    cursor: state.composer.cursor,
    focused: true,
    unicode: state.unicode,
    running: state.running,
    maxLines: Math.max(1, layout.composer.height - COMPOSER_EXTRA_ROWS),
  })
}
