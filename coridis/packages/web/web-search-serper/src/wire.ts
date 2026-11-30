/**
 * Pure Serper wire mapping. This module knows Serper's JSON shape and nothing
 * about networking, retries, or environment variables.
 *
 * @module @coridis/web-search-serper/wire
 */

import { WebError } from '@coridis/web'
import type { WebSearchRequest, WebSearchResult, WebSearchSource } from '@coridis/web'

/** Result count used when the neutral request omits `maxResults`. */
export const DEFAULT_RESULT_COUNT = 10

/** Serper's effective `num` upper bound used by this provider. */
export const MAX_RESULT_COUNT = 10

/** Internal query length cap, counted in Unicode code points. */
export const MAX_QUERY_CODE_POINTS = 200

/** Request body accepted by `POST /search`. */
export interface WireSearchRequest {
  readonly q: string
  readonly num: number
}

/** Map the neutral request to Serper's request body. */
export function toWireRequest(request: WebSearchRequest): WireSearchRequest {
  if (
    request.query.trim() === ''
    || [...request.query].length > MAX_QUERY_CODE_POINTS
  ) {
    throw new WebError(
      'WEB_INVALID_REQUEST',
      `search query must be non-empty and at most ${MAX_QUERY_CODE_POINTS} Unicode code points`,
    )
  }

  return {
    q: request.query,
    num: clampCount(request.maxResults),
  }
}

/** Map a successful Serper response to the neutral result. */
export function fromWireResponse(data: unknown): WebSearchResult {
  if (!isRecord(data)) {
    throw new WebError(
      'WEB_UPSTREAM_ERROR',
      'Serper search returned an invalid response',
    )
  }
  if (data.organic !== undefined && !Array.isArray(data.organic)) {
    throw new WebError(
      'WEB_UPSTREAM_ERROR',
      'Serper search returned an invalid response: "organic" must be an array',
    )
  }

  const sources: WebSearchSource[] = []
  for (const result of data.organic ?? []) {
    if (!isRecord(result)) continue
    const url = typeof result.link === 'string' ? result.link : ''
    if (url.trim() === '') continue

    const title = nonBlankString(result.title) ?? url
    const snippet = nonBlankString(result.snippet)
    sources.push({
      title,
      url,
      ...(snippet === undefined ? {} : { snippet }),
    })
  }
  return { sources }
}

function clampCount(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value)) return DEFAULT_RESULT_COUNT
  return Math.min(MAX_RESULT_COUNT, Math.max(1, Math.floor(value)))
}

function nonBlankString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value : undefined
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}