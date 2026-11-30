/**
 * Frame composition: choose the base screen, then layer the help card.
 *
 * @module @coridis/tui-app/views
 */

import { composerLineCount } from '@coridis/tui-components'
import { CellBuffer, makeCell, rect } from '@coridis/tui-render'
import { theme } from '@coridis/tui-theme'
import type { AppState } from '../model/app-state.ts'
import { drawActiveSession } from './active-session.ts'
import { computeChrome } from './chrome.ts'
import { drawEmptySession } from './empty-session.ts'
import { drawHelpOverlay } from './help.ts'

/** Build one full frame for the given terminal size. */
export function drawState(
  width: number,
  height: number,
  state: AppState,
  now = 0,
): CellBuffer {
  const buffer = new CellBuffer(width, height, makeCell(' ', { bg: theme.bgBase.rgb }))
  const composerLines = composerLineCount(
    state.composer.value,
    Math.max(1, width - 4),
    state.composer.cursor,
  )
  const layout = computeChrome(width, height, composerLines)

  if (state.view === 'empty') drawEmptySession(buffer, layout, state, now)
  else drawActiveSession(buffer, layout, state, now)

  if (state.showHelp) {
    drawHelpOverlay(buffer, rect(
      0,
      layout.composer.y,
      width,
      Math.max(0, layout.ruleBottom.y - layout.composer.y),
    ))
  }
  return buffer
}
