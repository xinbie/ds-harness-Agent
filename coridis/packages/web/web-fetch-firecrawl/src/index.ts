/**
 * Firecrawl scrape provider for `ctx.web`. A Service Provider only: it maps the
 * neutral fetch request to Firecrawl's `/v2/scrape` and back.
 *
 * @module @coridis/web-fetch-firecrawl
 */

import type { Context } from '@deepseek-ai/cordis'
import { createProvider } from './provider.ts'

/** Cordis plugin name used by loader diagnostics. */
export const name = 'web-fetch-firecrawl'

/** The seam this provider registers into. */
export const inject = ['web']

/** Provider configuration. */
export interface Config {
  /** Provider id. Defaults to `firecrawl`. */
  readonly id?: string
  /** Environment variable holding the API key. Defaults to `FIRECRAWL_API_KEY`. */
  readonly apiKeyEnv?: string
  /** API base URL. Defaults to `https://api.firecrawl.dev`. */
  readonly baseURL?: string
  /** Per-attempt timeout in milliseconds. Defaults to 60000. */
  readonly timeoutMs?: number
  /** Maximum retries for 408, 429, 5xx, and network failures. Defaults to 1. */
  readonly maxRetries?: number
}

/** Register the Firecrawl fetch provider on `ctx.web`. */
export function apply(ctx: Context, config: Config = {}): void {
  const provider = createProvider(config)
  ctx.effect(() => ctx.web.registerFetchProvider(provider), 'web-fetch-firecrawl.provide')
}