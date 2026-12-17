/**
 * Anthropic Messages adapter for `ctx.llm`. It owns wire-format translation
 * only; retries, compaction, and session logging are other plugins' concerns.
 *
 * @module @coridis/llm-anthropic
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
export const name = 'llm-anthropic'

/** The model seam this provider registers into. */
export const inject = ['llm']

/** Provider configuration. */
export interface Config {
  /** Adapter id. Defaults to `anthropic`. */
  readonly id?: string
  /** Default model id. Defaults to `claude-sonnet-5-5`. */
  readonly model?: string
  /** Additional model ids this adapter serves. */
  readonly models?: readonly string[]
  /** API base URL. Defaults to `https://api.anthropic.com`. */
  readonly baseURL?: string
  /** Environment variable that holds the API key. Defaults to `ANTHROPIC_API_KEY`. */
  readonly apiKeyEnv?: string
  /** Request timeout in milliseconds. Defaults to 120000. */
  readonly timeoutMs?: number
  /** `max_tokens` sent with each request. Defaults to 8192. */
  readonly maxTokens?: number
  /** `anthropic-version` header. Defaults to `2023-06-01`. */
  readonly version?: string
}

interface WireTextBlock {
  readonly type: 'text'
  readonly text: string
}

interface WireToolUseBlock {
  readonly type: 'tool_use'
  readonly id: string
  readonly name: string
  readonly input: unknown
}

interface WireToolResultBlock {
  readonly type: 'tool_result'
  readonly tool_use_id: string
  readonly content: string
  readonly is_error?: boolean
}

type WireBlock = WireTextBlock | WireToolUseBlock | WireToolResultBlock

interface WireMessage {
  readonly role: 'user' | 'assistant'
  readonly content: WireBlock[]
}

interface WireResponse {
  readonly content?: readonly {
    readonly type?: string
    readonly text?: string
    readonly id?: string
    readonly name?: string
    readonly input?: unknown
  }[]
  readonly stop_reason?: string | null
  readonly error?: { readonly type?: string; readonly message?: string }
}

/** Register an Anthropic Messages adapter on `ctx.llm`. */
export function apply(ctx: Context, config: Config = {}): void {
  const adapter = createAdapter(config)
  ctx.effect(() => ctx.llm.registerAdapter(adapter), 'llm-anthropic.provide')
}

function createAdapter(config: Config): LlmAdapter {
  const id = config.id ?? 'anthropic'
  const model = config.model ?? 'claude-sonnet-5-5'
  const models = config.models ?? [model]
  const baseURL = (config.baseURL ?? 'https://api.anthropic.com').replace(/\/+$/, '')
  const apiKeyEnv = config.apiKeyEnv ?? 'ANTHROPIC_API_KEY'
  const timeoutMs = config.timeoutMs ?? 120_000
  const maxTokens = config.maxTokens ?? 8_192
  const version = config.version ?? '2023-06-01'

  return {
    id,
    models,
    stream(request) {
      return streamCompletion({ request, baseURL, apiKeyEnv, timeoutMs, maxTokens, version })
    },
  }
}

interface StreamOptions {
  readonly request: StreamRequest
  readonly baseURL: string
  readonly apiKeyEnv: string
  readonly timeoutMs: number
  readonly maxTokens: number
  readonly version: string
}

async function* streamCompletion(options: StreamOptions): AsyncGenerator<StreamChunk> {
  const apiKey = process.env[options.apiKeyEnv]
  if (!apiKey) {
    throw new Error(`Anthropic API key is missing: set ${options.apiKeyEnv}`)
  }

  const controller = new AbortController()
  const abort = () => controller.abort(options.request.signal?.reason)
  options.request.signal?.addEventListener('abort', abort, { once: true })
  const timer = setTimeout(
    () => controller.abort(new Error('Anthropic request timed out')),
    options.timeoutMs,
  )
  timer.unref?.()

  try {
    const { system, messages } = toWireMessages(options.request.messages)
    const body = {
      model: options.request.model,
      max_tokens: options.maxTokens,
      ...(system === '' ? {} : { system }),
      messages,
      ...(options.request.tools?.length
        ? {
            tools: options.request.tools.map(tool => ({
              name: tool.name,
              description: tool.description,
              input_schema: tool.parameters,
            })),
          }
        : {}),
    }

    const response = await fetch(`${options.baseURL}/v1/messages`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': options.version,
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    })

    const text = await response.text()
    if (!response.ok) {
      throw new Error(`Anthropic request failed (${response.status}): ${describeFailure(text)}`)
    }

    let data: WireResponse
    try {
      data = JSON.parse(text) as WireResponse
    } catch {
      throw new Error(`Anthropic returned invalid JSON: ${truncate(text)}`)
    }
    if (data.error) {
      throw new Error(`Anthropic error: ${data.error.message ?? truncate(text)}`)
    }

    const blocks = data.content
    if (!Array.isArray(blocks)) {
      throw new Error('Anthropic returned no content')
    }

    const calls: ToolCallBlock[] = []
    for (const [index, block] of blocks.entries()) {
      if (block.type === 'text' && typeof block.text === 'string' && block.text !== '') {
        yield { type: 'text-delta', text: block.text }
        continue
      }
      if (block.type === 'tool_use') {
        const call: ToolCallBlock = {
          type: 'tool-call',
          id: block.id ?? `anthropic-call-${index}`,
          name: block.name ?? '',
          arguments: JSON.stringify(block.input ?? {}),
        }
        calls.push(call)
        yield { type: 'tool-call', call }
      }
    }

    yield {
      type: 'finish',
      reason: calls.length > 0
        ? 'tool-calls'
        : data.stop_reason === 'max_tokens'
          ? 'length'
          : 'stop',
    }
  } finally {
    clearTimeout(timer)
    options.request.signal?.removeEventListener('abort', abort)
  }
}

/** Map neutral messages to Anthropic's `system` string plus user/assistant turns. */
function toWireMessages(messages: readonly Message[]): {
  system: string
  messages: WireMessage[]
} {
  const system: string[] = []
  const wire: WireMessage[] = []

  const pushTurn = (role: 'user' | 'assistant', blocks: WireBlock[]): void => {
    if (blocks.length === 0) return
    const last = wire[wire.length - 1]
    if (last !== undefined && last.role === role) {
      wire[wire.length - 1] = { role, content: [...last.content, ...blocks] }
      return
    }
    wire.push({ role, content: blocks })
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
      const out: WireBlock[] = []
      const text = blocks
        .filter(block => block.type === 'text')
        .map(block => block.text)
        .join('')
      if (text !== '') out.push({ type: 'text', text })
      for (const block of blocks) {
        if (block.type !== 'tool-call') continue
        out.push({
          type: 'tool_use',
          id: block.id,
          name: block.name,
          input: parseArguments(block.arguments),
        })
      }
      pushTurn('assistant', out)
      continue
    }

    if (message.role === 'tool') {
      const out: WireBlock[] = []
      for (const block of blocks) {
        if (block.type !== 'tool-result') continue
        out.push({
          type: 'tool_result',
          tool_use_id: block.toolCallId,
          content: block.content,
          ...(block.isError === true ? { is_error: true } : {}),
        })
      }
      // Tool results travel in a user turn; consecutive results are merged.
      pushTurn('user', out)
      continue
    }

    const text = blocks
      .filter(block => block.type === 'text')
      .map(block => block.text)
      .join('')
    pushTurn('user', text === '' ? [] : [{ type: 'text', text }])
  }

  return {
    system: system.filter(part => part !== '').join('\n'),
    messages: wire,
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