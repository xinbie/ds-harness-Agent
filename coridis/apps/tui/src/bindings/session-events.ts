/**
 * Session event projections for the transcript. User messages are added by
 * the composer submission, so the durable `user/message` event is skipped to
 * avoid drawing the same text twice.
 *
 * @module @coridis/tui-app/bindings/session-events
 */

import type { Session, SessionEvent } from '@coridis/session'
import type { TranscriptEntry } from '@coridis/tui-components'
import { toolEventToEntries } from './tool-events.ts'

/** Rebuild the transcript for an existing Session (used by `--session`). */
export function sessionHistory(session: Session): TranscriptEntry[] {
  const entries: TranscriptEntry[] = []
  for (const event of session.events) {
    if (event.type === 'user/message') {
      entries.push({ role: 'user', text: event.data.text })
    } else {
      entries.push(...sessionEventToEntries(event))
    }
  }
  return entries
}

/** Convert one durable event into zero or more transcript rows. */
export function sessionEventToEntries(event: SessionEvent): TranscriptEntry[] {
  switch (event.type) {
    case 'user/message':
      return []
    case 'assistant/message':
      return event.data.text.trim() === ''
        ? []
        : [{ role: 'assistant', text: event.data.text }]
    case 'run/error':
      return [{ role: 'error', text: event.data.message }]
    default:
      return toolEventToEntries(event)
  }
}
