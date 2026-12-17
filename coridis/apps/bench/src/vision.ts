/**
 * Tool-based vision for the bench agent: send one image to the same
 * OpenAI-compatible endpoint the Runner provided, using the temporary
 * credential. This is a separate model call, not native image input to the
 * main loop.
 *
 * @module @coridis/bench/vision
 */

import type { LoadedImage } from './media.ts'

/** Inputs for one tool-based vision request. */
export interface BenchVisionOptions {
  readonly baseUrl: string
  readonly key: string
  readonly question: string
  readonly image: LoadedImage
  readonly timeoutMs: number
  readonly model?: string
  readonly fallbackModel?: string
  readonly signal?: AbortSignal
}

/** Ask the bench endpoint to describe/answer about one image. */
export async function askBenchVision(options: BenchVisionOptions): Promise<string> {
  const endpoint = `${options.baseUrl.replace(/\/+$/, '')}/chat/completions`
  const body = (model: string | undefined): unknown => ({
    ...(model === undefined ? {} : { model }),
    stream: false,
    messages: [{
      role: 'user',
      content: [
        { type: 'text', text: options.question },
        {
          type: 'image_url',
          image_url: { url: `data:${options.image.mimeType};base64,${options.image.base64}` },
        },
      ],
    }],
  })

  const candidates: readonly (string | undefined)[] = options.model === undefined
    ? [undefined, options.fallbackModel]
    : [options.model]

  for (const model of candidates) {
    if (model === undefined && options.model !== undefined) continue
    const attempt = await request(endpoint, options.key, body(model), options.signal, options.timeoutMs)
    if (!attempt.response.ok) {
      if (model === undefined && options.fallbackModel !== undefined && /model/i.test(attempt.text)) {
        continue
      }
      throw new Error(`bench vision request failed (${attempt.response.status}): ${truncate(attempt.text)}`)
    }
    let data: unknown
    try {
      data = JSON.parse(attempt.text)
    } catch {
      throw new Error(`bench vision returned invalid JSON: ${truncate(attempt.text)}`)
    }
    const text = parseContent(data)
    if (text.trim() === '') throw new Error('bench vision returned an empty answer')
    return text.trim().length <= 20_000 ? text.trim() : `${text.trim().slice(0, 20_000)}\n…[truncated]`
  }
  throw new Error('bench vision request failed: no usable model configuration')
}

interface Attempt {
  readonly response: Response
  readonly text: string
}

async function request(
  endpoint: string,
  key: string,
  body: unknown,
  external: AbortSignal | undefined,
  timeoutMs: number,
): Promise<Attempt> {
  const controller = new AbortController()
  const onAbort = (): void => controller.abort()
  external?.addEventListener('abort', onAbort, { once: true })
  const timer = setTimeout(() => controller.abort(new Error('vision timed out')), timeoutMs)
  timer.unref?.()
  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${key}`,
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    })
    return { response, text: await response.text() }
  } catch (error) {
    if (external?.aborted === true) throw new Error('vision request aborted')
    throw new Error(`bench vision request failed: ${describe(error)}`)
  } finally {
    clearTimeout(timer)
    external?.removeEventListener('abort', onAbort)
  }
}

function parseContent(data: unknown): string {
  const root = asRecord(data)
  if (root === undefined) throw new Error('bench vision returned a non-object response')
  const error = asRecord(root.error)
  if (error !== undefined) {
    throw new Error(`bench vision error: ${typeof error.message === 'string' ? error.message : 'unknown error'}`)
  }
  const choice = asRecord(asArray(root.choices)?.[0])
  const message = choice === undefined ? undefined : asRecord(choice.message)
  if (message === undefined) throw new Error('bench vision returned no message')
  if (typeof message.content === 'string') return message.content
  const parts = asArray(message.content) ?? []
  return parts
    .map(part => {
      const block = asRecord(part)
      return block !== undefined && typeof block.text === 'string' ? block.text : ''
    })
    .filter(text => text !== '')
    .join('\n')
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined
}

function asArray(value: unknown): readonly unknown[] | undefined {
  return Array.isArray(value) ? value : undefined
}

function truncate(text: string): string {
  const compact = text.replace(/\s+/g, ' ').trim()
  if (compact === '') return '(empty response body)'
  return compact.length <= 400 ? compact : `${compact.slice(0, 399)}…`
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
