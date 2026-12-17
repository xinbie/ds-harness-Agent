/**
 * Pure Firecrawl wire mapping. This module knows Firecrawl's JSON shape and
 * nothing about networking, retries, or environment variables.
 *
 * @module @coridis/web-fetch-firecrawl/wire
 */

import { WebError } from '@coridis/web'
import type { WebFetchRequest, WebFetchResult } from '@coridis/web'

/** Request body accepted by `POST /v2/scrape`. */
export interface WireScrapeRequest {
  readonly url: string
  readonly formats: readonly ['markdown']
  readonly onlyMainContent: true
  readonly removeBase64Images: true
}

/** Map the neutral request to Firecrawl's request body. */
export function toWireRequest(request: WebFetchRequest): WireScrapeRequest {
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

  return {
    url: request.url,
    formats: ['markdown'],
    onlyMainContent: true,
    removeBase64Images: true,
  }
}

/** Map a successful Firecrawl response to the neutral result. */
export function fromWireResponse(data: unknown, requestedUrl: string): WebFetchResult {
  if (!isRecord(data)) {
    throw upstream('Firecrawl returned an invalid response')
  }
  if (data.success === false) {
    const detail = errorDetail(data)
    throw upstream(`Firecrawl scrape failed${detail === '' ? '' : `: ${detail}`}`, data)
  }

  const payload = isRecord(data.data) ? data.data : undefined
  const markdown = payload !== undefined && typeof payload.markdown === 'string'
    ? payload.markdown
    : undefined
  if (markdown === undefined || markdown.trim() === '') {
    throw upstream('Firecrawl returned no markdown content', data)
  }

  const metadata = payload !== undefined && isRecord(payload.metadata)
    ? payload.metadata
    : undefined
  const title = metadataTitle(metadata?.title)
  const url = typeof metadata?.sourceURL === 'string' && metadata.sourceURL.trim() !== ''
    ? metadata.sourceURL
    : requestedUrl

  return {
    url,
    ...(title === undefined ? {} : { title }),
    text: markdown,
  }
}

function metadataTitle(value: unknown): string | undefined {
  if (typeof value === 'string') return value.trim() === '' ? undefined : value
  if (Array.isArray(value)) {
    for (const item of value) {
      if (typeof item === 'string' && item.trim() !== '') return item
    }
  }
  return undefined
}

function errorDetail(data: Record<string, unknown>): string {
  if (typeof data.error === 'string' && data.error.trim() !== '') return data.error
  if (isRecord(data.error) && typeof data.error.message === 'string' && data.error.message.trim() !== '') {
    return data.error.message
  }
  return ''
}

function invalid(message: string): WebError {
  return new WebError('WEB_INVALID_REQUEST', message)
}

function upstream(message: string, cause?: unknown): WebError {
  return new WebError(
    'WEB_UPSTREAM_ERROR',
    message,
    cause === undefined ? {} : { cause },
  )
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}