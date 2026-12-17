/**
 * Full-width shell chrome: product banner, two horizontal rules, the footer,
 * and the prompt/body rectangles. There is no sidebar; the reference UI keeps
 * one column of content.
 *
 * @module @coridis/tui-app/views/chrome
 */

import { COMPOSER_EXTRA_ROWS, drawBanner, drawStatusBar, paint } from '@coridis/tui-components'
import { rect } from '@coridis/tui-render'
import type { CellBuffer, Rect } from '@coridis/tui-render'
import { theme } from '@coridis/tui-theme'
import type { AppState } from '../model/app-state.ts'
import { statusHints, statusMode, statusRight } from '../model/view-model.ts'

/** Resolved screen regions for one frame. */
export interface ChromeLayout {
  readonly header: Rect
  readonly ruleTop: Rect
  readonly body: Rect
  readonly composer: Rect
  readonly ruleBottom: Rect
  readonly status: Rect
}

/**
 * Compute chrome and content regions. `composerLines` is the number of visual
 * prompt rows; it is capped so the transcript keeps at least one row when the
 * screen is tall enough.
 */
export function computeChrome(width: number, height: number, composerLines = 1): ChromeLayout {
  const w = Math.max(1, Math.floor(width))
  const h = Math.max(2, Math.floor(height))
  // The two-line block wordmark needs 9 rows beside the text block.
  const wideMark = w >= 80 && h >= 12
  const headerHeight = Math.min(wideMark ? 9 : h >= 10 ? 4 : 3, Math.max(0, h - 3))
  const status = rect(0, h - 1, w, 1)
  const ruleBottom = rect(0, Math.max(0, h - 2), w, h >= 3 ? 1 : 0)
  const ruleTopY = Math.min(headerHeight, Math.max(0, h - 2))
  const ruleTop = rect(0, ruleTopY, w, h >= 2 ? 1 : 0)

  const panelTop = ruleTopY + 1
  const panelBottom = Math.max(panelTop, h - 2)
  const panelHeight = Math.max(0, panelBottom - panelTop)
  const inputRows = Math.min(Math.max(1, composerLines), 5)
  const composerHeight = Math.min(inputRows + COMPOSER_EXTRA_ROWS, panelHeight)
  const composer = rect(0, panelTop, w, composerHeight)
  const body = rect(
    0,
    composer.y + composer.height,
    w,
    Math.max(0, panelBottom - (composer.y + composer.height)),
  )

  return {
    header: rect(0, 0, w, headerHeight),
    ruleTop,
    body,
    composer,
    ruleBottom,
    status,
  }
}

/** Draw the persistent chrome for the current state. */
export function drawChrome(
  buffer: CellBuffer,
  layout: ChromeLayout,
  state: AppState,
  now = 0,
): void {
  drawBanner(buffer, layout.header, {
    name: 'coridis',
    version: state.version,
    model: state.model,
    effort: state.effort,
    billing: state.billing,
    workspace: state.workspace,
    unicode: state.unicode,
    now,
  })
  drawRule(buffer, layout.ruleTop, state.unicode)
  drawRule(buffer, layout.ruleBottom, state.unicode)
  drawStatusBar(buffer, layout.status, {
    mode: statusMode(state),
    hints: statusHints(),
    right: statusRight(state),
    running: state.running,
    unicode: state.unicode,
  })
}

function drawRule(buffer: CellBuffer, area: Rect, unicode: boolean): void {
  if (area.width < 1 || area.height < 1) return
  buffer.drawHorizontal(area.y, area.x, area.width, unicode ? '─' : '-',
    paint(theme.borderSubtle, theme.bgBase))
}
