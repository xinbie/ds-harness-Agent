/**
 * Bench model adapter: wraps the Runner-provided OpenAI-compatible endpoint
 * (`<baseurl>/chat/completions`, Bearer credential) as an `LlmAdapter`.
 *
 * The platform chooses the model, so the wire body omits `model` unless the
 * endpoint rejects the request for that reason, in which case it retries once
 * with `fallbackModel`.
 *
 * @module @coridis/bench/adapter
 */

import type {
  ContentBlock,
  LlmAdapter,
  Message,
  StreamChunk,
  StreamRequest,
  ToolCallBlock,
} from '@coridis/llm'

/** One response's token accounting, when the endpoint reports it. */
export interface BenchUsage {
  readonly promptTokens?: number
  readonly completionTokens?: number
  readonly totalTokens?: number
}

/** Options for one bench model endpoint. */
export interface BenchAdapterOptions {
  readonly baseUrl: string
  readonly key: string
  readonly timeoutMs: number
  /** Wire `model` field; omitted when undefined. */
  readonly model?: string
  /** Retry model when the endpoint rejects a model-less request. */
  readonly fallbackModel?: string
  /** Truncate older tool results before sending. Defaults to true. */
  readonly compact?: boolean
  /** Character cap for tool results older than the two most recent. Defaults to 800. */
  readonly oldToolMaxChars?: number
  /** Called once per successful model response with its usage, if present. */
  readonly onUsage?: (usage: BenchUsage) => void
  /** Called immediately before each model HTTP request. */
  readonly onRequest?: (model: string | undefined) => void
  /** Extra attempts for transient 408/429/5xx/network errors. Defaults to 2. */
  readonly maxRetries?: number
}

/** Build the bench adapter registered as `models: ['bench']`. */
export function createBenchAdapter(options: BenchAdapterOptions): LlmAdapter {
  const endpoint = `${options.baseUrl.replace(/\/+$/, '')}/chat/completions`
  const compact = options.compact ?? true
  const oldToolMaxChars = Math.max(100, Math.floor(options.oldToolMaxChars ?? 800))
  const maxRetries = Math.max(0, Math.floor(options.maxRetries ?? 2))
  return {
    id: 'bench',
    models: ['bench'],
    async *stream(request: StreamRequest): AsyncGenerator<StreamChunk> {
      const messages = compact ? compactMessages(request.messages, oldToolMaxChars) : request.messages
      const candidates: readonly (string | undefined)[] = options.model === undefined
        ? [undefined, options.fallbackModel]
        : [options.model]

      for (const model of candidates) {
        if (model === undefined && options.model !== undefined) continue
        const body = buildBody(messages, request.tools, model)
        for (let attemptIndex = 0; attemptIndex <= maxRetries; attemptIndex++) {
          options.onRequest?.(model)
          let attempt: WireAttempt
          try {
            attempt = await postOnce(endpoint, options.key, body, request.signal, options.timeoutMs)
          } catch (error) {
            if (request.signal?.aborted === true) throw error
            if (attemptIndex < maxRetries) {
              await sleep(500 * (attemptIndex + 1))
              continue
            }
            throw error
          }

          if (!attempt.response.ok) {
            const status = attempt.response.status
            if (isModelLimit(attempt.text)) {
              throw new Error(`bench model request failed (${status}): ${truncate(attempt.text)}`)
            }
            if (model === undefined && options.fallbackModel !== undefined && needsModelField(attempt.text)) {
              break
            }
            if (attemptIndex < maxRetries && isRetryableStatus(status)) {
              await sleep(500 * (attemptIndex + 1))
              continue
            }
            throw new Error(`bench model request failed (${status}): ${truncate(attempt.text)}`)
          }

          let data: unknown
          try {
            data = JSON.parse(attempt.text)
          } catch {
            throw new Error(`bench model returned invalid JSON: ${truncate(attempt.text)}`)
          }
          options.onUsage?.(parseUsage(data))
          const parsed = parseChatResponse(data)
          if (parsed.content !== '') {
            yield { type: 'text-delta', text: parsed.content }
          }
          for (const call of parsed.toolCalls) {
            yield { type: 'tool-call', call }
          }
          yield { type: 'finish', reason: parsed.reason }
          return
        }
      }
      throw new Error('bench model request failed: no usable model configuration')
    },
  }
}

function isModelLimit(body: string): boolean {
  return /model_limit|模型调用上限/.test(body)
}

function isRetryableStatus(status: number): boolean {
  return status === 408 || status === 429 || status === 502 || status === 503 || status === 504
}

function sleep(ms: number): Promise<void> {
  return new Promise(resolve => {
    const timer = setTimeout(resolve, ms)
    timer.unref?.()
  })
}

interface WireAttempt {
  readonly response: Response
  readonly text: string
}

async function postOnce(
  endpoint: string,
  key: string,
  body: unknown,
  signal: AbortSignal | undefined,
  timeoutMs: number,
): Promise<WireAttempt> {
  const controller = new AbortController()
  const onAbort = (): void => controller.abort()
  signal?.addEventListener('abort', onAbort, { once: true })
  const timer = setTimeout(() => controller.abort(new Error('bench model request timed out')), timeoutMs)
  timer.unref?.()
  try {
    let response: Response
    try {
      response = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${key}`,
        },
        body: JSON.stringify(body),
        signal: controller.signal,
      })
    } catch (error) {
      if (signal?.aborted === true) throw new Error('bench run was aborted')
      throw new Error(`bench model request failed: ${describe(error)}`)
    }
    const text = await response.text()
    return { response, text }
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', onAbort)
  }
}

function buildBody(
  messages: readonly Message[],
  tools: StreamRequest['tools'],
  model: string | undefined,
): unknown {
  return {
    ...(model === undefined ? {} : { model }),
    stream: false,
    messages: toWireMessages(messages),
    ...(tools === undefined || tools.length === 0
      ? {}
      : {
          tools: tools.map(tool => ({
            type: 'function',
            function: {
              name: tool.name,
              description: tool.description,
              parameters: tool.parameters,
            },
          })),
        }),
  }
}

/**
 * Keep the most recent tool result(s) intact and truncate older ones. The
 * full session is re-sent on every step, so without this the same long pages
 * are billed again and again, quadratically. As the number of tool results
 * grows, the older cap shrinks and only the latest result stays full.
 */
export function compactMessages(
  messages: readonly Message[],
  oldToolMaxChars: number,
): readonly Message[] {
  const result = [...messages]
  const toolIndexes: number[] = []
  for (let index = 0; index < result.length; index++) {
    if (result[index]?.role === 'tool') toolIndexes.push(index)
  }
  const count = toolIndexes.length
  const recentFull = count <= 4 ? 2 : 1
  const cap = count <= 3
    ? Math.max(oldToolMaxChars, 1_200)
    : count <= 6
      ? oldToolMaxChars
      : count <= 9
        ? Math.max(300, Math.floor(oldToolMaxChars / 2))
        : Math.max(200, Math.floor(oldToolMaxChars / 4))

  for (let position = count - 1; position >= 0; position--) {
    const index = toolIndexes[position]!
    if (count - position <= recentFull) continue
    result[index] = truncateMessage(result[index]!, cap)
  }
  return result
}

function truncateMessage(message: Message, maxChars: number): Message {
  if (typeof message.content === 'string') {
    return message.content.length <= maxChars
      ? message
      : { role: message.role, content: `${message.content.slice(0, maxChars)}\n…[truncated]` }
  }
  return {
    role: message.role,
    content: message.content.map(block => block.type === 'tool-result' && block.content.length > maxChars
      ? { ...block, content: `${block.content.slice(0, maxChars)}\n…[truncated]` }
      : block),
  }
}

interface WireCall {
  readonly id: string
  readonly type: 'function'
  readonly function: { readonly name: string; readonly arguments: string }
}

interface WireMessage {
  readonly role: 'system' | 'user' | 'assistant' | 'tool'
  readonly content?: string
  readonly tool_calls?: readonly WireCall[]
  readonly tool_call_id?: string
}

function toWireMessages(messages: readonly Message[]): readonly WireMessage[] {
  const wire: WireMessage[] = []
  for (const message of messages) {
    if (message.role === 'system') {
      wire.push({ role: 'system', content: textOf(message) })
      continue
    }
    if (message.role === 'user') {
      wire.push({ role: 'user', content: textOf(message) })
      continue
    }
    if (message.role === 'assistant') {
      const blocks = blocksOf(message)
      const calls = blocks
        .filter((block): block is Extract<ContentBlock, { readonly type: 'tool-call' }> => block.type === 'tool-call')
        .map(block => ({
          id: block.id,
          type: 'function' as const,
          function: { name: block.name, arguments: block.arguments },
        }))
      const text = blocks
        .filter((block): block is Extract<ContentBlock, { readonly type: 'text' }> => block.type === 'text')
        .map(block => block.text)
        .join('')
      wire.push({
        role: 'assistant',
        ...(text === '' ? {} : { content: text }),
        ...(calls.length === 0 ? {} : { tool_calls: calls }),
      })
      continue
    }
    // Tool results.
    for (const block of blocksOf(message)) {
      if (block.type !== 'tool-result') continue
      wire.push({ role: 'tool', tool_call_id: block.toolCallId, content: block.content })
    }
  }
  return wire
}

function textOf(message: Message): string {
  if (typeof message.content === 'string') return message.content
  return message.content
    .filter((block): block is Extract<ContentBlock, { readonly type: 'text' }> => block.type === 'text')
    .map(block => block.text)
    .join('')
}

function blocksOf(message: Message): readonly ContentBlock[] {
  return typeof message.content === 'string'
    ? [{ type: 'text', text: message.content }]
    : message.content
}

interface ParsedChat {
  readonly content: string
  readonly toolCalls: readonly ToolCallBlock[]
  readonly reason: 'stop' | 'tool-calls' | 'length' | 'error'
}

function parseChatResponse(data: unknown): ParsedChat {
  const root = asRecord(data)
  if (root === undefined) throw new Error('bench model returned a non-object response')
  const error = asRecord(root.error)
  if (error !== undefined) {
    const message = typeof error.message === 'string' ? error.message : 'unknown error'
    throw new Error(`bench model error: ${message}`)
  }
  const choice = asRecord(asArray(root.choices)?.[0])
  const message = choice === undefined ? undefined : asRecord(choice.message)
  if (message === undefined) throw new Error('bench model returned no message')

  const content = typeof message.content === 'string' ? message.content : ''
  const toolCalls: ToolCallBlock[] = []
  for (const [index, raw] of (asArray(message.tool_calls) ?? []).entries()) {
    const call = asRecord(raw)
    if (call === undefined) continue
    const fn = asRecord(call.function)
    toolCalls.push({
      type: 'tool-call',
      id: typeof call.id === 'string' ? call.id : `bench-call-${index}`,
      name: typeof fn?.name === 'string' ? fn.name : '',
      arguments: typeof fn?.arguments === 'string' ? fn.arguments : '{}',
    })
  }

  const finish = choice?.finish_reason
  const reason = finish === 'tool_calls'
    ? 'tool-calls'
    : finish === 'length'
      ? 'length'
      : finish === 'error'
        ? 'error'
        : 'stop'
  return { content, toolCalls, reason }
}

function parseUsage(data: unknown): BenchUsage {
  const root = asRecord(data)
  const usage = root === undefined ? undefined : asRecord(root.usage)
  if (usage === undefined) return {}
  const prompt = numberOr(usage.prompt_tokens ?? usage.promptTokens ?? usage.input_tokens)
  const completion = numberOr(usage.completion_tokens ?? usage.completionTokens ?? usage.output_tokens)
  const total = numberOr(usage.total_tokens ?? usage.totalTokens)
  return {
    ...(prompt === undefined ? {} : { promptTokens: prompt }),
    ...(completion === undefined ? {} : { completionTokens: completion }),
    ...(total === undefined ? {} : { totalTokens: total }),
  }
}

function numberOr(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

function needsModelField(body: string): boolean {
  return /\bmodel\b/.test(body.slice(0, 2_000))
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
  return compact.length <= 500 ? compact : `${compact.slice(0, 499)}…`
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
