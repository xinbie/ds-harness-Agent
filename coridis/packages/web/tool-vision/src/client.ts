/**
 * HTTP client for the vision tool: one request, bounded retries, timeouts,
 * caller cancellation, and response normalization.
 *
 * @module @coridis/tool-vision/client
 */

import { buildWireRequest, parseWireResponse } from './wire.ts'
import type { ImagePayload, VisionProvider, WireAnswer } from './wire.ts'

/** Everything needed for one vision request. */
export interface VisionRequestOptions {
  readonly provider: VisionProvider
  readonly baseURL: string
  readonly model: string
  readonly apiKeyEnv: string
  readonly question: string
  readonly image: ImagePayload
  readonly maxTokens: number
  readonly maxOutputChars: number
  readonly timeoutMs: number
  readonly maxRetries: number
  readonly signal?: AbortSignal
}

/** Ask a vision model about one image and return capped plain text. */
export async function askVision(options: VisionRequestOptions): Promise<string> {
  const apiKey = process.env[options.apiKeyEnv]
  if (apiKey === undefined || apiKey.trim() === '') {
    throw new Error(`vision API key is missing: set ${options.apiKeyEnv}`)
  }

  const request = buildWireRequest({
    provider: options.provider,
    baseURL: options.baseURL,
    model: options.model,
    apiKey,
    question: options.question,
    image: options.image,
    maxTokens: options.maxTokens,
  })

  for (let attempt = 0; ; attempt++) {
    if (isAborted(options.signal)) throw new AbortError()
    try {
      return renderAnswer(await attemptRequest(options, request), options.maxOutputChars)
    } catch (error) {
      const normalized = toError(error)
      if (isAborted(options.signal)) throw new AbortError()
      if (attempt >= options.maxRetries || !isRetryable(normalized)) throw normalized
      const waitMs = normalized instanceof HttpError
        ? Math.max(normalized.retryAfterMs ?? 0, backoffMs(attempt))
        : backoffMs(attempt)
      await sleep(waitMs, options.signal)
    }
  }
}

class HttpError extends Error {
  readonly status: number
  readonly retryAfterMs: number | undefined

  constructor(status: number, message: string, retryAfterMs: number | undefined) {
    super(message)
    this.name = 'VisionHttpError'
    this.status = status
    this.retryAfterMs = retryAfterMs
  }
}

class TransportError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'VisionTransportError'
  }
}

class AbortError extends Error {
  constructor() {
    super('vision request aborted')
    this.name = 'VisionAbortError'
  }
}

interface PreparedRequest {
  readonly url: string
  readonly headers: Readonly<Record<string, string>>
  readonly body: unknown
}

async function attemptRequest(
  options: VisionRequestOptions,
  request: PreparedRequest,
): Promise<WireAnswer> {
  const deadline = withDeadline(options.timeoutMs, options.signal)
  try {
    let response: Response
    try {
      response = await fetch(request.url, {
        method: 'POST',
        headers: request.headers,
        body: JSON.stringify(request.body),
        signal: deadline.signal,
      })
    } catch (error) {
      throw transportError(error, options.signal, deadline)
    }

    let text: string
    try {
      text = await response.text()
    } catch (error) {
      throw transportError(error, options.signal, deadline)
    }

    if (!response.ok) {
      throw new HttpError(
        response.status,
        `vision request failed (${response.status}): ${truncateBody(text)}`,
        retryAfterMs(response.headers.get('retry-after')),
      )
    }

    let payload: unknown
    try {
      payload = JSON.parse(text)
    } catch {
      throw new Error(`vision provider returned invalid JSON: ${truncateBody(text)}`)
    }

    try {
      return parseWireResponse(options.provider, payload)
    } catch (error) {
      throw new Error(`vision response was not usable: ${describe(error)}`)
    }
  } finally {
    deadline.dispose()
  }
}

interface Deadline {
  readonly signal: AbortSignal
  timedOut(): boolean
  dispose(): void
}

function withDeadline(timeoutMs: number, external: AbortSignal | undefined): Deadline {
  const controller = new AbortController()
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    controller.abort()
  }, timeoutMs)
  timer.unref?.()

  const onAbort = (): void => controller.abort()
  if (external?.aborted === true) {
    controller.abort()
  } else {
    external?.addEventListener('abort', onAbort, { once: true })
  }

  return {
    signal: controller.signal,
    timedOut: () => timedOut,
    dispose: () => {
      clearTimeout(timer)
      external?.removeEventListener('abort', onAbort)
    },
  }
}

function transportError(
  error: unknown,
  external: AbortSignal | undefined,
  deadline: Deadline,
): Error {
  if (external?.aborted === true) return new AbortError()
  if (deadline.timedOut()) return new TransportError('vision request timed out')
  return new TransportError(`vision request failed: ${describe(error)}`)
}

function isRetryable(error: Error): boolean {
  if (error instanceof AbortError) return false
  if (error instanceof HttpError) {
    return error.status === 408 || error.status === 429 || error.status >= 500
  }
  return error instanceof TransportError
}

function backoffMs(attempt: number): number {
  return Math.min(3_000, 500 * (attempt + 1))
}

function retryAfterMs(header: string | null): number | undefined {
  if (header === null) return undefined
  const seconds = Number(header)
  if (Number.isFinite(seconds) && seconds >= 0) {
    return Math.min(3_000, Math.floor(seconds * 1_000))
  }
  const date = Date.parse(header)
  if (!Number.isNaN(date)) {
    return Math.min(3_000, Math.max(0, date - Date.now()))
  }
  return undefined
}

async function sleep(ms: number, signal: AbortSignal | undefined): Promise<void> {
  if (signal?.aborted === true) throw new AbortError()
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      cleanup()
      resolve()
    }, ms)
    const onAbort = (): void => {
      cleanup()
      reject(new AbortError())
    }
    const cleanup = (): void => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
    }
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

function renderAnswer(answer: WireAnswer, maxChars: number): string {
  const text = answer.truncated
    ? `${answer.text}\n\n[truncated by provider: max output tokens reached]`
    : answer.text
  if (text.length <= maxChars) return text
  return `${text.slice(0, maxChars)}\n\n[truncated at ${maxChars} characters]`
}

function truncateBody(text: string): string {
  const compact = text.replace(/\s+/g, ' ').trim()
  if (compact === '') return '(empty response body)'
  return compact.length <= 500 ? compact : `${compact.slice(0, 499)}…`
}

function toError(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error))
}

function isAborted(signal: AbortSignal | undefined): boolean {
  return signal?.aborted === true
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
