/**
 * Fan-out merge search provider. It runs one neutral query against several
 * registered search providers concurrently and merges the sources with
 * deduplication, so a single `web_search` tool call can consult DeepSeek,
 * Tavily, and Serper at once.
 *
 * This is a composition layer over `ctx.web.searchWith()`, not a vendor
 * client: it imports no other provider package.
 *
 * @module @coridis/web-search-multi
 */

import type { Context } from '@deepseek-ai/cordis'
import { WebError } from '@coridis/web'
import type {
  WebSearchProvider,
  WebSearchRequest,
  WebSearchResult,
} from '@coridis/web'
import { mergeSources } from './merge.ts'

/** Cordis plugin name used by loader diagnostics. */
export const name = 'web-search-multi'

/** The seam this provider registers into. */
export const inject = ['web']

/** Backends used when the config omits `backends`. */
export const DEFAULT_BACKENDS = ['deepseek', 'tavily', 'serper'] as const

/** Provider configuration. */
export interface Config {
  /** Provider id. Defaults to `multi`. */
  readonly id?: string
  /** Backend ids fanned out per request, in merge priority order. */
  readonly backends?: readonly string[]
  /** Cap on merged sources. Defaults to 10. */
  readonly maxSources?: number
  /** Allow partial success; only fails when every backend fails. Defaults to true. */
  readonly tolerateFailures?: boolean
  /** Per-request fan-out timeout in milliseconds. Defaults to 30000. */
  readonly timeoutMs?: number
}

/** Register the fan-out provider on `ctx.web`. */
export function apply(ctx: Context, config: Config = {}): void {
  const id = config.id ?? 'multi'
  const backends = config.backends ?? DEFAULT_BACKENDS
  if (backends.includes(id)) {
    throw new Error(`web-search-multi backend list must not contain its own id "${id}"`)
  }
  const maxSources = Math.max(1, Math.floor(config.maxSources ?? 10))
  const tolerateFailures = config.tolerateFailures ?? true
  const timeoutMs = Math.max(1, Math.floor(config.timeoutMs ?? 30_000))

  const provider: WebSearchProvider = {
    id,
    async search(request: WebSearchRequest): Promise<WebSearchResult> {
      const timeout = AbortSignal.timeout(timeoutMs)
      const signal = request.signal === undefined
        ? timeout
        : AbortSignal.any([request.signal, timeout])
      const shared: WebSearchRequest = { ...request, signal }

      const settled = await Promise.allSettled(
        backends.map(backend => ctx.web.searchWith(backend, shared)),
      )

      const rejected = settled
        .map((s, index) => s.status === 'rejected'
          ? `${backends[index]}: ${describeError(s.reason)}`
          : undefined)
        .filter((entry): entry is string => entry !== undefined)
      if (!tolerateFailures && rejected.length > 0) {
        const failure = settled.find(s => s.status === 'rejected')
        if (failure?.status === 'rejected') throw failure.reason
      }

      const fulfilled = settled
        .map(s => s.status === 'fulfilled' ? s.value : undefined)
        .filter((entry): entry is WebSearchResult => entry !== undefined)
      if (fulfilled.length === 0) {
        throw new WebError(
          'WEB_UPSTREAM_ERROR',
          `all web search backends failed (${backends.join(', ')}): ${rejected.join('; ')}`,
        )
      }

      return mergeSources(fulfilled, maxSources)
    },
  }

  ctx.effect(() => ctx.web.registerSearchProvider(provider), 'web-search-multi.provide')
}

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}