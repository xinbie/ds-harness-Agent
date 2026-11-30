/**
 * Compose boot + state + terminal loop. `main` owns teardown: the profile is
 * disposed even if the terminal loop throws.
 *
 * @module @coridis/tui-app/main
 */

import { detectColorMode } from '@coridis/tui-theme'
import type { RunInvocation } from './args.ts'
import { sessionHistory } from './bindings/session-events.ts'
import { runLoop } from './loop.ts'
import { initialState } from './model/app-state.ts'
import { bootTui } from './profile-boot.ts'
import { Terminal } from './terminal.ts'

/** Run one interactive session. */
export async function main(invocation: RunInvocation): Promise<void> {
  const booted = await bootTui({
    profile: invocation.profile,
    preset: invocation.preset,
    patches: invocation.patches,
    ...(invocation.model === undefined ? {} : { model: invocation.model }),
    ...(invocation.workspace === undefined ? {} : { workspace: invocation.workspace }),
    ...(invocation.sessionId === undefined ? {} : { sessionId: invocation.sessionId }),
  })

  try {
    const workspace = booted.ctx.tuiStartup.workspace
    const session = booted.ctx.sessions.get(booted.run.sessionId)
    const state = initialState({
      workspace,
      model: booted.ctx.tuiStartup.model,
      unicode: invocation.unicode,
      colorMode: invocation.color === 'auto' ? detectColorMode() : invocation.color,
      ...(session === undefined ? {} : { entries: sessionHistory(session) }),
      ...(invocation.initialPrompt === undefined
        ? {}
        : { initialPrompt: invocation.initialPrompt }),
    })
    await runLoop({
      ctx: booted.ctx,
      run: booted.run,
      terminal: new Terminal(),
      state,
    })
  } finally {
    await booted.dispose()
  }
}
