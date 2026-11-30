/**
 * `agent/*` event projections.
 *
 * @module @coridis/tui-app/bindings/agent-events
 */

import type { AgentStatus } from '@coridis/agent'
import type { AppAction } from '../model/app-state.ts'

/** Map the agent status event onto the reducer vocabulary. */
export function agentStatusAction(status: AgentStatus): AppAction {
  return { type: 'agent/status', status }
}
