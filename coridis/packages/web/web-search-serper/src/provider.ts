/**
 * Serper HTTP provider: request execution, timeout, retry, and error
 * classification. Wire mapping lives in `wire.ts`.
 *
 * @module @coridis/web-search-serper/provider
 */

import { WebError } from '@coridis/web'
import type {
  WebErrorCode,
  WebSearchProvider,
  WebSearchRequest,
  WebSearchResult,
} from '@coridis/web'
import type { Config } from './index.ts'
import { fromWireResponse, toWireRequest } from './wire.ts'

const RETRY_BASE_MS = 500
const RETRY_AFTER_CAP_MS = 2_000
const ERROR_BODY_LIMIT = 500

/** Create the Serper implementation of the neutral search provider. */
export function createProvider(config: Config): WebSearchProvider {
  const id = config.id ?? 'serper'
  const apiKeyEnv = config.apiKeyEnv ?? 'SERPER_API_KEY'
  const baseURL = (config.baseURL ?? 'https://google.serper.dev').replace(/\/+$/, '')
  const endpoint = `${baseURL}/search`
  const timeoutMs = Math.max(1, Math.floor(config.timeoutMs ?? 30_000))
  const maxRetries = Math.max(0, Math.floor(config.maxRetries ?? 1))

  return {
    id,
    async search(request: WebSearchRequest): Promise<WebSearchResult> {
      const apiKey = process.env[apiKeyEnv]
      if (apiKey === undefined || apiKey === '') {
        throw new WebError(
          'WEB_UNAUTHORIZED',
          `Serper API key is missing: set ${apiKeyEnv}`,
        )
      }
      const body = JSON.stringify(toWireRequest(request))

      for (let attempt = 0; ; attempt += 1) {
        const timeout = AbortSignal.timeout(timeoutMs)
        const signal = request.signal === undefined
          ? timeout
          : AbortSignal.any([request.signal, timeout])

        let response: Response
        try {
          response = await fetch(endpoint, {
            method: 'POST',
            headers: {
              'x-api-key': apiKey,
              'content-type': 'application/json',
              accept: 'application/json',
            },
            body,
            signal,
          })
        } catch (error) {
          if (signal.aborted) throw timeoutError(timeoutMs, error)
          if (attempt < maxRetries) {
            await pause(RETRY_BASE_MS, request.signal)
            continue
          }
          throw upstreamError(`Serper search request failed: ${describeError(error)}`, error)
        }

        let text: string
        try {
          text = await response.text()
        } catch (error) {
          if (signal.aborted) throw timeoutError(timeoutMs, error)
          if (attempt < maxRetries) {
            await pause(RETRY_BASE_MS, request.signal)
            continue
          }
          throw upstreamError(
            `Serper search response could not be read: ${describeError(error)}`,
            error,
          )
        }

        if (!response.ok) {
          if (isRetryableStatus(response.status) && attempt < maxRetries) {
            await pause(retryDelay(response.headers.get('retry-after')), request.signal)
            continue
          }
          throw new WebError(
            statusCode(response.status),
            errorMessage(response, text),
            { status: response.status },
          )
        }

        let data: unknown
        try {
          data = JSON.parse(text)
        } catch (error) {
          throw upstreamError(
            `Serper search returned invalid JSON: ${truncate(text)}`,
            error,
          )
        }
        return fromWireResponse(data)
      }
    },
  }
}

function statusCode(status: number): WebErrorCode {
  if (status === 400 || status === 413) return 'WEB_INVALID_REQUEST'
  if (status === 401 || status === 403) return 'WEB_UNAUTHORIZED'
  if (status === 402) return 'WEB_QUOTA_EXCEEDED'
  if (status === 429) return 'WEB_RATE_LIMITED'
  return 'WEB_UPSTREAM_ERROR'
}

function isRetryableStatus(status: number): boolean {
  return status === 408 || status === 429 || (status >= 500 && status <= 599)
}

function retryDelay(retryAfter: string | null): number {
  if (retryAfter !== null && retryAfter.trim() !== '') {
    const seconds = Number(retryAfter)
    if (Number.isFinite(seconds) && seconds >= 0) {
      return Math.min(RETRY_AFTER_CAP_MS, Math.floor(seconds * 1_000))
    }
  }
  return RETRY_BASE_MS
}

function errorMessage(response: Response, text: string): string {
  const status = response.statusText === ''
    ? `${response.status}`
    : `${response.status} ${response.statusText}`
  const detail = upstreamErrorMessage(text)
  return `Serper search failed (${status})${detail === '' ? '' : `: ${detail}`}`
}

function upstreamErrorMessage(text: string): string {
  const trimmed = text.trim()
  if (trimmed === '') return ''
  try {
    const data: unknown = JSON.parse(trimmed)
    if (isRecord(data)) {
      if (typeof data.message === 'string' && data.message.trim() !== '') {
        return truncate(data.message)
      }
      if (
        isRecord(data.error)
        && typeof data.error.message === 'string'
        && data.error.message.trim() !== ''
      ) {
        return truncate(data.error.message)
      }
    }
  } catch {
    // Fall through to the raw body.
  }
  return truncate(trimmed)
}

function timeoutError(timeoutMs: number, cause: unknown): WebError {
  return new WebError(
    'WEB_TIMEOUT',
    `Serper search was aborted or timed out after ${timeoutMs}ms`,
    { cause },
  )
}

function upstreamError(message: string, cause: unknown): WebError {
  return new WebError('WEB_UPSTREAM_ERROR', message, { cause })
}

function pause(ms: number, signal: AbortSignal | undefined): Promise<void> {
  if (signal?.aborted === true) {
    return Promise.reject(new WebError('WEB_TIMEOUT', 'Serper search was cancelled'))
  }
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    timer.unref?.()

    function onAbort(): void {
      clearTimeout(timer)
      reject(new WebError('WEB_TIMEOUT', 'Serper search was cancelled'))
    }

    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

function describeError(error: unknown): string {
  return truncate(error instanceof Error ? error.message : String(error))
}

function truncate(text: string): string {
  return text.length <= ERROR_BODY_LIMIT
    ? text
    : `${text.slice(0, ERROR_BODY_LIMIT - 1)}…`
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}