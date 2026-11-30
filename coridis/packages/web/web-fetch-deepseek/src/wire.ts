/**
 * Pure DeepSeek Fetch wire mapping. This module knows the vendor's JSON shape
 * and nothing about networking, retries, or environment variables.
 *
 * @module @coridis/web-fetch-deepseek/wire
 */

import { WebError } from '@coridis/web'
import type { WebFetchRequest, WebFetchResult } from '@coridis/web'

/** DeepSeek's hard cap on the target URL length. */
export const MAX_URL_LENGTH = 8192

/** Request body accepted by `POST /v1/tools/fetch`. */
export interface WireFetchRequest {
  readonly url: string
}

/** Map the neutral request to DeepSeek's request body. */
export function toWireRequest(request: WebFetchRequest): WireFetchRequest {
  if (request.url.length > MAX_URL_LENGTH) {
    throw invalid('fetch URL must not exceed 8192 characters')
  }
  let parsed: URL
  try {
    parsed = new URL(request.url)
  } catch {
    throw invalid('fetch URL is not a valid URL')
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw invalid('only http(s) URLs can be fetched')
  }
  if (parsed.host === '') {
    throw invalid('fetch URL must include a host')
  }
  if (parsed.username !== '' || parsed.password !== '') {
    throw invalid('fetch URL must not carry a username or password')
  }
  return { url: request.url }
}

/** Map a successful DeepSeek response to the neutral result. */
export function fromWireResponse(data: unknown, requestedUrl: string): WebFetchResult {
  if (!isRecord(data) || typeof data.content !== 'string') {
    throw new WebError(
      'WEB_UPSTREAM_ERROR',
      'DeepSeek fetch returned an invalid response: expected a "content" string',
    )
  }
  const title = typeof data.title === 'string' && data.title.trim() !== ''
    ? data.title
    : undefined
  return {
    url: requestedUrl,
    ...(title === undefined ? {} : { title }),
    text: data.content,
  }
}

function invalid(message: string): WebError {
  return new WebError('WEB_INVALID_REQUEST', message)
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}