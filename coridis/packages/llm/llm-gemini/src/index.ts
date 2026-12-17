/**
 * Google Gemini `generateContent` adapter for `ctx.llm`. It owns wire-format
 * translation only; retries, compaction, and session logging are other
 * plugins' concerns.
 *
 * @module @coridis/llm-gemini
 */

import type { Context } from '@deepseek-ai/cordis'
import type {
  ContentBlock,
  LlmAdapter,
  Message,
  StreamChunk,
  StreamRequest,
  ToolCallBlock,
} from '@coridis/llm'

/** Cordis plugin name used by loader diagnostics. */
export const name = 'llm-gemini'

/** The model seam this provider registers into. */
export const inject = ['llm']

/** Provider configuration. */
export interface Config {
  /** Adapter id. Defaults to `gemini`. */
  readonly id?: string
  /** Default model id. Defaults to `gemini-2.5-pro`. */
  readonly model?: string
  /** Additional model ids this adapter serves. */
  readonly models?: readonly string[]
  /** API base URL. Defaults to `https://generativelanguage.googleapis.com`. */
  readonly baseURL?: string
  /** Environment variable that holds the API key. Defaults to `GEMINI_API_KEY`. */
  readonly apiKeyEnv?: string
  /** Request timeout in milliseconds. Defaults to 120000. */
  readonly timeoutMs?: number
  /** Optional `generationConfig.maxOutputTokens`. */
  readonly maxOutputTokens?: number
}

interface WireFunctionCall {
  readonly name: string
  readonly args?: unknown
}

interface WireFunctionResponse {
  readonly name: string
  readonly response: Readonly<Record<string, unknown>>
}

interface WirePart {
  readonly text?: string
  readonly functionCall?: WireFunctionCall
  readonly functionResponse?: WireFunctionResponse
}

interface WireContent {
  readonly role: 'user' | 'model'
  readonly parts: WirePart[]
}

interface WireResponse {
  readonly candidates?: readonly {
    readonly content?: { readonly parts?: readonly WirePart[] }
    readonly finishReason?: string | null
  }[]
  readonly error?: { readonly message?: string; readonly status?: string }
}

/** Register a Gemini generateContent adapter on `ctx.llm`. */
export function apply(ctx: Context, config: Config = {}): void {
  const adapter = createAdapter(config)
  ctx.effect(() => ctx.llm.registerAdapter(adapter), 'llm-gemini.provide')
}

function createAdapter(config: Config): LlmAdapter {
  const id = config.id ?? 'gemini'
  const model = config.model ?? 'gemini-2.5-pro'
  const models = config.models ?? [model]
  const baseURL = (config.baseURL ?? 'https://generativelanguage.googleapis.com').replace(/\/+$/, '')
  const apiKeyEnv = config.apiKeyEnv ?? 'GEMINI_API_KEY'
  const timeoutMs = config.timeoutMs ?? 120_000
  const maxOutputTokens = config.maxOutputTokens

  return {
    id,
    models,
    stream(request) {
      return streamCompletion({
        request,
        baseURL,
        apiKeyEnv,
        timeoutMs,
        ...(maxOutputTokens === undefined ? {} : { maxOutputTokens }),
      })
    },
  }
}

interface StreamOptions {
  readonly request: StreamRequest
  readonly baseURL: string
  readonly apiKeyEnv: string
  readonly timeoutMs: number
  readonly maxOutputTokens?: number
}

async function* streamCompletion(options: StreamOptions): AsyncGenerator<StreamChunk> {
  const apiKey = process.env[options.apiKeyEnv]
  if (!apiKey) {
    throw new Error(`Gemini API key is missing: set ${options.apiKeyEnv}`)
  }

  const controller = new AbortController()
  const abort = () => controller.abort(options.request.signal?.reason)
  options.request.signal?.addEventListener('abort', abort, { once: true })
  const timer = setTimeout(
    () => controller.abort(new Error('Gemini request timed out')),
    options.timeoutMs,
  )
  timer.unref?.()

  try {
    const { system, contents } = toWireContents(options.request.messages)
    const body = {
      ...(system === '' ? {} : { systemInstruction: { parts: [{ text: system }] } }),
      contents,
      ...(options.request.tools?.length
        ? {
            tools: [{
              functionDeclarations: options.request.tools.map(tool => ({
                name: tool.name,
                description: tool.description,
                parameters: sanitizeSchema(tool.parameters),
              })),
            }],
          }
        : {}),
      ...(options.maxOutputTokens === undefined
        ? {}
        : { generationConfig: { maxOutputTokens: options.maxOutputTokens } }),
    }

    const endpoint = `${options.baseURL}/v1beta/models/${encodeURIComponent(options.request.model)}:generateContent`
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-goog-api-key': apiKey,
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    })

    const text = await response.text()
    if (!response.ok) {
      throw new Error(`Gemini request failed (${response.status}): ${describeFailure(text)}`)
    }

    let data: WireResponse
    try {
      data = JSON.parse(text) as WireResponse
    } catch {
      throw new Error(`Gemini returned invalid JSON: ${truncate(text)}`)
    }
    if (data.error) {
      throw new Error(`Gemini error: ${data.error.message ?? truncate(text)}`)
    }

    const candidate = data.candidates?.[0]
    if (candidate === undefined) {
      throw new Error('Gemini returned no candidates')
    }

    const parts = candidate.content?.parts ?? []
    const calls: ToolCallBlock[] = []
    for (const [index, part] of parts.entries()) {
      if (typeof part.text === 'string' && part.text !== '') {
        yield { type: 'text-delta', text: part.text }
        continue
      }
      if (part.functionCall !== undefined) {
        const call: ToolCallBlock = {
          type: 'tool-call',
          id: `gemini-call-${index}`,
          name: part.functionCall.name,
          arguments: JSON.stringify(part.functionCall.args ?? {}),
        }
        calls.push(call)
        yield { type: 'tool-call', call }
      }
    }

    yield {
      type: 'finish',
      reason: calls.length > 0
        ? 'tool-calls'
        : candidate.finishReason === 'MAX_TOKENS'
          ? 'length'
          : 'stop',
    }
  } finally {
    clearTimeout(timer)
    options.request.signal?.removeEventListener('abort', abort)
  }
}

/** Map neutral messages to Gemini `systemInstruction` plus user/model turns. */
function toWireContents(messages: readonly Message[]): {
  system: string
  contents: WireContent[]
} {
  const system: string[] = []
  const contents: WireContent[] = []
  const callNames = new Map<string, string>()

  const pushTurn = (role: 'user' | 'model', parts: WirePart[]): void => {
    if (parts.length === 0) return
    const last = contents[contents.length - 1]
    if (last !== undefined && last.role === role) {
      contents[contents.length - 1] = { role, parts: [...last.parts, ...parts] }
      return
    }
    contents.push({ role, parts })
  }

  for (const message of messages) {
    if (message.role === 'system') {
      system.push(textOf(message))
      continue
    }

    const blocks: readonly ContentBlock[] = typeof message.content === 'string'
      ? [{ type: 'text', text: message.content }]
      : message.content

    if (message.role === 'assistant') {
      const parts: WirePart[] = []
      const text = blocks
        .filter(block => block.type === 'text')
        .map(block => block.text)
        .join('')
      if (text !== '') parts.push({ text })
      for (const block of blocks) {
        if (block.type !== 'tool-call') continue
        callNames.set(block.id, block.name)
        parts.push({ functionCall: { name: block.name, args: parseArguments(block.arguments) } })
      }
      pushTurn('model', parts)
      continue
    }

    if (message.role === 'tool') {
      const parts: WirePart[] = []
      for (const block of blocks) {
        if (block.type !== 'tool-result') continue
        parts.push({
          functionResponse: {
            name: callNames.get(block.toolCallId) ?? block.toolCallId,
            response: {
              content: block.content,
              ...(block.isError === true ? { isError: true } : {}),
            },
          },
        })
      }
      pushTurn('user', parts)
      continue
    }

    const text = blocks
      .filter(block => block.type === 'text')
      .map(block => block.text)
      .join('')
    pushTurn('user', text === '' ? [] : [{ text }])
  }

  return {
    system: system.filter(part => part !== '').join('\n'),
    contents,
  }
}

function textOf(message: Message): string {
  if (typeof message.content === 'string') return message.content
  return message.content
    .filter(block => block.type === 'text')
    .map(block => block.text)
    .join('')
}

function parseArguments(raw: string): unknown {
  try {
    return JSON.parse(raw) as unknown
  } catch {
    return {}
  }
}

/**
 * Gemini accepts an OpenAPI subset of JSON Schema. Drop keys it rejects while
 * keeping the shape the tools declared.
 */
function sanitizeSchema(schema: Readonly<Record<string, unknown>>): Record<string, unknown> {
  const clone = JSON.parse(JSON.stringify(schema)) as Record<string, unknown>
  const clean = (node: unknown): void => {
    if (typeof node !== 'object' || node === null) return
    if (Array.isArray(node)) {
      for (const item of node) clean(item)
      return
    }
    const record = node as Record<string, unknown>
    delete record.additionalProperties
    delete record.$schema
    for (const value of Object.values(record)) clean(value)
  }
  clean(clone)
  return clone
}

function describeFailure(text: string): string {
  try {
    const data: unknown = JSON.parse(text)
    if (
      typeof data === 'object'
      && data !== null
      && !Array.isArray(data)
      && typeof (data as Record<string, unknown>).error === 'object'
      && (data as Record<string, unknown>).error !== null
    ) {
      const message = ((data as Record<string, unknown>).error as Record<string, unknown>).message
      if (typeof message === 'string' && message !== '') return truncate(message)
    }
  } catch {
    // Fall through to the raw body.
  }
  return truncate(text)
}

function truncate(text: string, limit = 500): string {
  return text.length <= limit ? text : `${text.slice(0, limit)}…`
}
