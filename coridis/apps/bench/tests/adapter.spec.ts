import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Message, StreamRequest } from '@coridis/llm'
import { compactMessages, createBenchAdapter } from '../src/adapter.ts'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

function chatResponse(payload: unknown): Response {
  return new Response(JSON.stringify(payload), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  })
}

function request(tools: boolean): StreamRequest {
  return {
    model: 'bench',
    messages: [
      { role: 'system', content: 'persona' },
      { role: 'user', content: 'do it' },
    ],
    ...(tools ? {
      tools: [{
        name: 'write_file',
        description: 'write',
        parameters: { type: 'object', properties: {}, required: [] },
      }],
    } : {}),
  }
}

async function chunks(adapter: ReturnType<typeof createBenchAdapter>, req: StreamRequest): Promise<unknown[]> {
  const out: unknown[] = []
  for await (const chunk of adapter.stream(req)) out.push(chunk)
  return out
}

describe('bench adapter', () => {
  it('posts to /chat/completions without a model field and parses tool calls', async () => {
    const fetchMock = vi.fn(async () => chatResponse({
      choices: [{
        message: {
          content: '',
          tool_calls: [{
            id: 'call-1',
            type: 'function',
            function: { name: 'write_file', arguments: '{"path":"a.txt"}' },
          }],
        },
        finish_reason: 'tool_calls',
      }],
    }))
    vi.stubGlobal('fetch', fetchMock)
    const adapter = createBenchAdapter({
      baseUrl: 'https://bench.test/v1',
      key: 'secret',
      timeoutMs: 5_000,
    })

    const out = await chunks(adapter, request(true))
    expect(out).toEqual([
      { type: 'tool-call', call: { type: 'tool-call', id: 'call-1', name: 'write_file', arguments: '{"path":"a.txt"}' } },
      { type: 'finish', reason: 'tool-calls' },
    ])

    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('https://bench.test/v1/chat/completions')
    expect((init.headers as Record<string, string>).authorization).toBe('Bearer secret')
    const body = JSON.parse(String(init.body)) as {
      model?: string
      stream: boolean
      tools: unknown[]
      messages: unknown[]
    }
    expect(body.model).toBeUndefined()
    expect(body.stream).toBe(false)
    expect(body.tools).toHaveLength(1)
    expect(body.messages[0]).toEqual({ role: 'system', content: 'persona' })
  })

  it('yields text deltas and maps finish reasons', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => chatResponse({
      choices: [{ message: { content: 'answer' }, finish_reason: 'stop' }],
    })))
    const adapter = createBenchAdapter({ baseUrl: 'https://bench.test/v1', key: 'k', timeoutMs: 5_000 })
    expect(await chunks(adapter, request(false))).toEqual([
      { type: 'text-delta', text: 'answer' },
      { type: 'finish', reason: 'stop' },
    ])
  })

  it('retries once with the fallback model when the endpoint demands a model field', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ error: { message: 'missing required field: model' } }), { status: 400 }))
      .mockResolvedValueOnce(chatResponse({
        choices: [{ message: { content: 'ok' }, finish_reason: 'stop' }],
      }))
    vi.stubGlobal('fetch', fetchMock)
    const adapter = createBenchAdapter({
      baseUrl: 'https://bench.test/v1',
      key: 'k',
      timeoutMs: 5_000,
      fallbackModel: 'fallback-model',
    })

    expect(await chunks(adapter, request(false))).toEqual([
      { type: 'text-delta', text: 'ok' },
      { type: 'finish', reason: 'stop' },
    ])
    expect(fetchMock).toHaveBeenCalledTimes(2)
    const second = JSON.parse(String((fetchMock.mock.calls[1] as unknown as [string, RequestInit])[1].body)) as { model?: string }
    expect(second.model).toBe('fallback-model')
  })

  it('retries a transient 502 and succeeds', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response('<html>502 Bad Gateway</html>', { status: 502 }))
      .mockResolvedValueOnce(chatResponse({
        choices: [{ message: { content: 'recovered' }, finish_reason: 'stop' }],
      }))
    vi.stubGlobal('fetch', fetchMock)
    const adapter = createBenchAdapter({ baseUrl: 'https://bench.test/v1', key: 'k', timeoutMs: 5_000 })

    expect(await chunks(adapter, request(false))).toEqual([
      { type: 'text-delta', text: 'recovered' },
      { type: 'finish', reason: 'stop' },
    ])
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('surfaces provider errors and invalid JSON', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('boom', { status: 500 })))
    const adapter = createBenchAdapter({ baseUrl: 'https://bench.test/v1', key: 'k', timeoutMs: 5_000 })
    await expect(chunks(adapter, request(false))).rejects.toThrow(/failed \(500\)/)

    vi.stubGlobal('fetch', vi.fn(async () => new Response('<html>', { status: 200 })))
    await expect(chunks(adapter, request(false))).rejects.toThrow(/invalid JSON/)
  })

  it('reports token usage when the endpoint returns it', async () => {
    const seen: unknown[] = []
    vi.stubGlobal('fetch', vi.fn(async () => chatResponse({
      choices: [{ message: { content: 'ok' }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 120, completion_tokens: 8, total_tokens: 128 },
    })))
    const adapter = createBenchAdapter({
      baseUrl: 'https://bench.test/v1',
      key: 'k',
      timeoutMs: 5_000,
      onUsage: usage => { seen.push(usage) },
    })
    await chunks(adapter, request(false))
    expect(seen).toEqual([{ promptTokens: 120, completionTokens: 8, totalTokens: 128 }])
  })
})

describe('bench context compaction', () => {
  it('keeps the two most recent tool results and truncates older ones', () => {
    const long = 'x'.repeat(2_000)
    const messages: Message[] = [
      { role: 'system', content: 'sys' },
      { role: 'user', content: 'task' },
      { role: 'tool', content: [{ type: 'tool-result', toolCallId: 'c1', content: long }] },
      { role: 'tool', content: [{ type: 'tool-result', toolCallId: 'c2', content: long }] },
      { role: 'tool', content: [{ type: 'tool-result', toolCallId: 'c3', content: long }] },
      { role: 'tool', content: [{ type: 'tool-result', toolCallId: 'c4', content: long }] },
    ]
    const compacted = compactMessages(messages, 800)
    const toolText = (message: Message): string => {
      const block = Array.isArray(message.content) ? message.content[0] : undefined
      return block?.type === 'tool-result' ? block.content : ''
    }
    expect(toolText(compacted[2]!)).toContain('[truncated]')
    expect(toolText(compacted[3]!)).toContain('[truncated]')
    expect(toolText(compacted[4]!)).toHaveLength(2_000)
    expect(toolText(compacted[5]!)).toHaveLength(2_000)
    // The original messages are untouched.
    expect(toolText(messages[2]!)).toHaveLength(2_000)
  })

  it('shrinks older results more as the history grows', () => {
    const long = 'x'.repeat(2_000)
    const messages: Message[] = [
      { role: 'user', content: 'task' },
      ...Array.from({ length: 8 }, (_, index): Message => ({
        role: 'tool',
        content: [{ type: 'tool-result', toolCallId: `c${index}`, content: long }],
      })),
    ]
    const compacted = compactMessages(messages, 800)
    const toolText = (message: Message): string => {
      const block = Array.isArray(message.content) ? message.content[0] : undefined
      return block?.type === 'tool-result' ? block.content : ''
    }
    // 8 tool results: only the last stays full; the rest shrink to 400 chars.
    expect(toolText(compacted[compacted.length - 1]!)).toHaveLength(2_000)
    expect(toolText(compacted[compacted.length - 2]!)).toContain('[truncated]')
    expect(toolText(compacted[1]!)).toContain('[truncated]')
    expect(toolText(compacted[1]!).length).toBeLessThan(600)
  })

  it('sends compacted messages to the endpoint', async () => {
    const fetchMock = vi.fn(async () => chatResponse({
      choices: [{ message: { content: 'ok' }, finish_reason: 'stop' }],
    }))
    vi.stubGlobal('fetch', fetchMock)
    const adapter = createBenchAdapter({ baseUrl: 'https://bench.test/v1', key: 'k', timeoutMs: 5_000 })
    const req = request(false)
    const long = 'y'.repeat(2_000)
    await chunks(adapter, {
      ...req,
      messages: [
        { role: 'user', content: 'task' },
        { role: 'tool', content: [{ type: 'tool-result', toolCallId: 'a', content: long }] },
        { role: 'tool', content: [{ type: 'tool-result', toolCallId: 'b', content: long }] },
        { role: 'tool', content: [{ type: 'tool-result', toolCallId: 'c', content: long }] },
      ],
    })
    const body = JSON.parse(String((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body)) as {
      messages: readonly { role: string; content: string }[]
    }
    const toolMessages = body.messages.filter(message => message.role === 'tool')
    expect(toolMessages[0]?.content).toContain('[truncated]')
    expect(toolMessages[2]?.content).toHaveLength(2_000)
  })
})
