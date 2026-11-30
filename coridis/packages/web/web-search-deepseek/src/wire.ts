/**
 * Pure DeepSeek Search wire mapping. This module knows the vendor's JSON shape
 * and nothing about networking, retries, or environment variables.
 *
 * @module @coridis/web-search-deepseek/wire
 */

import { WebError } from '@coridis/web'
import type { WebSearchRequest, WebSearchResult, WebSearchSource } from '@coridis/web'

/** Result count used when the neutral request omits `maxResults`. */
export const DEFAULT_RESULT_COUNT = 10

/** DeepSeek's hard upper bound on `count`. */
export const MAX_RESULT_COUNT = 50

/** DeepSeek's upper bound on query length, counted in Unicode code points. */
export const MAX_QUERY_CODE_POINTS = 128

/** Request body accepted by `POST /v1/tools/search`. */
export interface WireSearchRequest {
  readonly query: string
  readonly count: number
  readonly need_content: false
}

/** Map the neutral request to DeepSeek's request body. */
export function toWireRequest(request: WebSearchRequest): WireSearchRequest {
  if (
    request.query.trim() === ''
    || codePointLength(request.query) > MAX_QUERY_CODE_POINTS
  ) {
    throw new WebError(
      'WEB_INVALID_REQUEST',
      `search query must be non-empty and at most ${MAX_QUERY_CODE_POINTS} Unicode code points`,
    )
  }

  return {
    query: request.query,
    count: clampCount(request.maxResults),
    need_content: false,
  }
}

/** Map a successful DeepSeek response to the neutral result. */
export function fromWireResponse(data: unknown): WebSearchResult {
  if (!isRecord(data) || !Array.isArray(data.results)) {
    throw new WebError(
      'WEB_UPSTREAM_ERROR',
      'DeepSeek search returned an invalid response: expected a "results" array',
    )
  }

  const sources: WebSearchSource[] = []
  for (const result of data.results) {
    if (!isRecord(result)) continue
    const url = typeof result.url === 'string' ? result.url : ''
    if (url.trim() === '') continue

    const title = nonBlankString(result.title) ?? url
    const snippet = nonBlankString(result.snippet)
    const summary = nonBlankString(result.summary)
    sources.push({
      title,
      url,
      ...(snippet === undefined ? {} : { snippet }),
      ...(summary === undefined ? {} : { summary }),
    })
  }
  return { sources }
}

function clampCount(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value)) return DEFAULT_RESULT_COUNT
  return Math.min(MAX_RESULT_COUNT, Math.max(1, Math.floor(value)))
}

function codePointLength(text: string): number {
  return [...text].length
}

function nonBlankString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value : undefined
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
