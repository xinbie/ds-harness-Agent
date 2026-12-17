import { Context } from '@deepseek-ai/cordis'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { LlmService } from '@coridis/llm'
import type { StreamChunk } from '@coridis/llm'
import * as openai from '../src/index.ts'

async function mount(config: Partial<openai.Config> = {}): Promise<Context> {
  const ctx = new Context()
  await ctx.plugin(LlmService)
  await ctx.plugin(openai, { model: 'gpt-test', baseURL: 'https://openai.test/v1', ...config })
  return ctx
}

async function collect(stream: AsyncIterable<StreamChunk>): Promise<StreamChunk[]> {
  const chunks: StreamChunk[] = []
  for await (const chunk of stream) chunks.push(chunk)
  return chunks
}

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  })
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

describe('OpenAI adapter', () => {
  it('maps messages, tools, text, and tool calls over the wire', async () => {
    vi.stubEnv('OPENAI_API_KEY', 'secret')
    const fetchMock = vi.fn(async () => jsonResponse({
      choices: [{
        message: {
          content: 'Let me check.',
          tool_calls: [{
            id: 'call-1',
            type: 'function',
            function: { name: 'read', arguments: '{"path":"a.txt"}' },
          }],
        },
        finish_reason: 'tool_calls',
      }],
    }))
    vi.stubGlobal('fetch', fetchMock)
    const ctx = await mount()

    const chunks = await collect(ctx.llm.stream({
      model: 'gpt-test',
      messages: [
        { role: 'system', content: 'You are helpful.' },
        { role: 'user', content: 'Read a.txt.' },
        {
          role: 'assistant',
          content: [{
            type: 'tool-call',
            id: 'call-1',
            name: 'read',
            arguments: '{"path":"a.txt"}',
          }],
        },
        {
          role: 'tool',
          content: [{ type: 'tool-result', toolCallId: 'call-1', content: 'hello' }],
        },
      ],
      tools: [{
        name: 'read',
        description: 'Read a file.',
        parameters: { type: 'object', properties: { path: { type: 'string' } } },
      }],
    }))

    expect(chunks).toEqual([
      { type: 'text-delta', text: 'Let me check.' },
      {
        type: 'tool-call',
        call: {
          type: 'tool-call',
          id: 'call-1',
          name: 'read',
          arguments: '{"path":"a.txt"}',
        },
      },
      { type: 'finish', reason: 'tool-calls' },
    ])

    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('https://openai.test/v1/chat/completions')
    expect((init.headers as Record<string, string>).authorization).toBe('Bearer secret')
    const body = JSON.parse(String(init.body)) as Record<string, unknown>
    expect(body).toMatchObject({
      model: 'gpt-test',
      stream: false,
      tools: [{
        type: 'function',
        function: {
          name: 'read',
          description: 'Read a file.',
          parameters: { type: 'object', properties: { path: { type: 'string' } } },
        },
      }],
    })
    expect((body.messages as unknown[]).length).toBe(4)
  })

  it('supports extra model ids and a plain text reply', async () => {
    vi.stubEnv('OPENAI_API_KEY', 'secret')
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({
      choices: [{ message: { content: 'hi' }, finish_reason: 'stop' }],
    })))
    const ctx = await mount({ models: ['gpt-test', 'gpt-test-mini'] })

    expect(ctx.llm.models()).toEqual(['gpt-test', 'gpt-test-mini'])
    expect(await collect(ctx.llm.stream({
      model: 'gpt-test-mini',
      messages: [{ role: 'user', content: 'hello' }],
    }))).toEqual([
      { type: 'text-delta', text: 'hi' },
      { type: 'finish', reason: 'stop' },
    ])
  })

  it('requires the API key and surfaces HTTP failures', async () => {
    vi.stubEnv('OPENAI_API_KEY', '')
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    const ctx = await mount()
    await expect(collect(ctx.llm.stream({
      model: 'gpt-test',
      messages: [{ role: 'user', content: 'x' }],
    }))).rejects.toThrow(/OpenAI API key is missing: set OPENAI_API_KEY/)
    expect(fetchMock).not.toHaveBeenCalled()

    vi.stubEnv('OPENAI_API_KEY', 'secret')
    vi.stubGlobal('fetch', vi.fn(async () => new Response(
      JSON.stringify({ error: { message: 'rate limited' } }),
      { status: 429 },
    )))
    await expect(collect(ctx.llm.stream({
      model: 'gpt-test',
      messages: [{ role: 'user', content: 'x' }],
    }))).rejects.toThrow(/OpenAI request failed \(429\): rate limited/)
  })
})