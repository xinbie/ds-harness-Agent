/**
 * The interactive startup provider. The TUI app writes these values through an
 * in-memory patch layer before boot, and the runner reads them through
 * `ctx.tuiStartup`.
 *
 * @module @coridis/tui/startup
 */

import type { Context } from '@deepseek-ai/cordis'

/** Stable Cordis plugin name. */
export const name = 'tui-startup'

/** Service name provided here and injected by the runner. */
export const TUI_STARTUP_SERVICE = 'tuiStartup'

/** Values the runner reads from {@link TUI_STARTUP_SERVICE}. */
export interface TuiStartupValues {
  /** Workspace shown in the banner. */
  readonly workspace: string
  /** Requested model id; the bundle's agent-loop row owns the actual default. */
  readonly model: string
  /** Exact Session identity to adopt; absent means a fresh one. */
  readonly sessionId?: string
}

/** Plugin configuration, written by the app's in-memory patch layer. */
export interface Config {
  readonly workspace?: string
  readonly model?: string
  readonly sessionId?: string
}

/** Publish the startup values consumed by `@coridis/tui`. */
export function apply(ctx: Context, config: Config = {}): void {
  const values: TuiStartupValues = {
    workspace: config.workspace ?? process.cwd(),
    model: config.model ?? 'deepseek-chat',
    ...(config.sessionId === undefined ? {} : { sessionId: config.sessionId }),
  }
  ctx.provide(TUI_STARTUP_SERVICE, values)
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    tuiStartup: TuiStartupValues
  }
}
