/**
 * DeepSeek Search provider for `ctx.web`. A Service Provider only: it maps the
 * neutral request to DeepSeek's Search API and back.
 *
 * @module @coridis/web-search-deepseek
 */

import type { Context } from '@deepseek-ai/cordis'
import { createProvider } from './provider.ts'

/** Cordis plugin name used by loader diagnostics. */
export const name = 'web-search-deepseek'

/** The seam this provider registers into. */
export const inject = ['web']

/** Provider configuration. */
export interface Config {
  /** Provider id. Defaults to `deepseek`. */
  readonly id?: string
  /** Environment variable holding the API key. Defaults to `DEEPSEEK_API_KEY`. */
  readonly apiKeyEnv?: string
  /** API base URL. Defaults to `https://api.deepseek.com`. */
  readonly baseURL?: string
  /** Per-attempt timeout in milliseconds. Defaults to 30000. */
  readonly timeoutMs?: number
  /** Maximum retries for 408, 429, 5xx, and network failures. Defaults to 1. */
  readonly maxRetries?: number
}

/** Register the DeepSeek search provider on `ctx.web`. */
export function apply(ctx: Context, config: Config = {}): void {
  const provider = createProvider(config)
  ctx.effect(() => ctx.web.registerSearchProvider(provider), 'web-search-deepseek.provide')
}
