/**
 * Empty-session screen: banner, rules, prompt, and footer. There is no hero;
 * the blank transcript area is the empty state.
 *
 * @module @coridis/tui-app/views/empty-session
 */

import { COMPOSER_EXTRA_ROWS, drawComposer } from '@coridis/tui-components'
import type { CellBuffer } from '@coridis/tui-render'
import type { AppState } from '../model/app-state.ts'
import { drawChrome } from './chrome.ts'
import type { ChromeLayout } from './chrome.ts'
import { drawErrorLine } from './error-line.ts'

/** Draw the empty state. */
export function drawEmptySession(
  buffer: CellBuffer,
  layout: ChromeLayout,
  state: AppState,
  now = 0,
): void {
  drawChrome(buffer, layout, state, now)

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
