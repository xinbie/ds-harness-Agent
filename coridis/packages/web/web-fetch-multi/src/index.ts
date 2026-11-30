/**
 * Fan-out fetch provider. Fetching one URL through several extractors in
 * parallel and returning the richest successful extraction gives the same
 * "fusion" shape as `web-search-multi`, adapted for single-page results.
 *
 * @module @coridis/web-fetch-multi
 */

import type { Context } from '@deepseek-ai/cordis'
import { WebError } from '@coridis/web'
import type { WebFetchProvider, WebFetchRequest, WebFetchResult } from '@coridis/web'

/** Cordis plugin name used by loader diagnostics. */
export const name = 'web-fetch-multi'

/** The seam this provider registers into. */
export const inject = ['web']

/** Backends used when the config omits `backends`. */
export const DEFAULT_BACKENDS = ['deepseek', 'tavily', 'http'] as const

/** Provider configuration. */
export interface Config {
  /** Provider id. Defaults to `multi`. */
  readonly id?: string
  /** Backend ids fanned out per request. */
  readonly backends?: readonly string[]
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
    throw new Error(`web-fetch-multi backend list must not contain its own id "${id}"`)
  }
  const tolerateFailures = config.tolerateFailures ?? true
  const timeoutMs = Math.max(1, Math.floor(config.timeoutMs ?? 30_000))

  const provider: WebFetchProvider = {
    id,
    async fetch(request: WebFetchRequest): Promise<WebFetchResult> {
      const timeout = AbortSignal.timeout(timeoutMs)
      const signal = request.signal === undefined
        ? timeout
        : AbortSignal.any([request.signal, timeout])
      const shared: WebFetchRequest = { ...request, signal }

      const settled = await Promise.allSettled(
        backends.map(backend => ctx.web.fetchWith(backend, shared)),
      )

      const failures = settled
        .map((s, index) => s.status === 'rejected'
          ? `${backends[index]}: ${describeError(s.reason)}`
          : undefined)
        .filter((entry): entry is string => entry !== undefined)
      if (!tolerateFailures && failures.length > 0) {
        const failure = settled.find(s => s.status === 'rejected')
        if (failure?.status === 'rejected') throw failure.reason
      }

      const fulfilled = settled
        .map(s => s.status === 'fulfilled' ? s.value : undefined)
        .filter((entry): entry is WebFetchResult => entry !== undefined)
      if (fulfilled.length === 0) {
        throw new WebError(
          'WEB_UPSTREAM_ERROR',
          `all web fetch backends failed (${backends.join(', ')}): ${failures.join('; ')}`,
        )
      }

      return pickBest(fulfilled)
    },
  }

  ctx.effect(() => ctx.web.registerFetchProvider(provider), 'web-fetch-multi.provide')
}

/**
 * Pick the extraction with the most information: body length dominates,
 * a title adds a small bonus. Backend order breaks exact ties.
 */
export function pickBest(results: readonly WebFetchResult[]): WebFetchResult {
  let best = results[0]!
  for (const result of results.slice(1)) {
    if (quality(result) > quality(best)) best = result
  }
  return best
}

function quality(result: WebFetchResult): number {
  const length = Math.min(result.text.length, 20_000) / 20_000 * 0.7
  const title = result.title !== undefined && result.title.trim() !== '' ? 0.2 : 0
  return length + title
}

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}