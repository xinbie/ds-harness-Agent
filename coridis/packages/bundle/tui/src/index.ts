/**
 * The interactive runner: create one Agent through `ctx.agents` and expose it
 * as `ctx.tuiRun`. The app owns the terminal loop and calls `submit()` for
 * each composer entry; disposing the run releases the agent.
 *
 * @module @coridis/tui
 */

import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@coridis/agent'
import type { TuiStartupValues } from './startup.ts'

/** Cordis plugin name used by loader diagnostics. */
export const name = 'tui-runner'

/** The startup provider plus the core services the runner drives. */
export const inject = ['tuiStartup', 'agents', 'sessions']

/** Runner overrides; normally everything comes from `tuiStartup`. */
export interface Config {
  readonly sessionId?: string
}

/** The live agent handle consumed by the terminal app. */
export interface TuiRun {
  readonly agent: Agent
  readonly sessionId: string
  /** Queue one human message and resolve when the turn settles. */
  submit(task: string): Promise<void>
  /** Release the agent and its session subscription. */
  dispose(): Promise<void>
}

/** Create the agent and publish it as `ctx.tuiRun`. */
export async function apply(ctx: Context, config: Config = {}): Promise<void> {
  const startup: TuiStartupValues = ctx.tuiStartup
  const sessionId = config.sessionId ?? startup.sessionId
  const handle = await ctx.agents.create({
    cwd: startup.workspace,
    ...(sessionId === undefined ? {} : { sessionId }),
  })
  const run: TuiRun = {
    agent: handle.agent,
    sessionId: handle.agent.sessionId,
    async submit(task: string): Promise<void> {
      handle.agent.followup(task)
      await handle.agent.whenIdle()
    },
    dispose: () => handle.dispose(),
  }
  ctx.effect(() => () => handle.dispose(), 'tui-runner.agent')
  ctx.provide('tuiRun', run)
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    tuiRun: TuiRun
  }
}
