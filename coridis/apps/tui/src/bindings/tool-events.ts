/**
 * Tool-call and tool-result projections. Arguments and results are shown as
 * untrusted text, never interpreted.
 *
 * @module @coridis/tui-app/bindings/tool-events
 */

import type { SessionEvent } from '@coridis/session'
import type { TranscriptEntry } from '@coridis/tui-components'

/** Keep the call row compact; the full arguments stay in the Session log. */
const TOOL_CALL_MAX_CHARS = 400
const TOOL_CALL_MAX_LINES = 4

/**
 * Cap the result preview so a large web_search payload cannot push its own
 * call row off screen. The full content remains in the Session event.
 */
const TOOL_RESULT_MAX_CHARS = 400
const TOOL_RESULT_MAX_LINES = 5

/** Convert tool-related Session events into transcript rows. */
export function toolEventToEntries(event: SessionEvent): TranscriptEntry[] {
  switch (event.type) {
    case 'tool/call':
      return [{
        role: 'tool',
        name: event.data.name,
        text: preview(event.data.arguments, TOOL_CALL_MAX_CHARS, TOOL_CALL_MAX_LINES),
        toolState: 'call',
      }]
    case 'tool/result':
      return [{
        role: event.data.isError ? 'error' : 'tool',
        name: event.data.name,
        text: preview(event.data.content, TOOL_RESULT_MAX_CHARS, TOOL_RESULT_MAX_LINES),
        toolState: 'result',
      }]
    default:
      return []
  }
}

function preview(text: string, maxChars: number, maxLines: number): string {
  let value = text
  let truncated = false

  const lines = value.split('\n')
  if (lines.length > maxLines) {
    value = lines.slice(0, maxLines).join('\n')
    truncated = true
  }
  if (value.length > maxChars) {
    value = value.slice(0, maxChars - 1)
    truncated = true
  }
  return truncated ? `${value.trimEnd()}…` : value
}
