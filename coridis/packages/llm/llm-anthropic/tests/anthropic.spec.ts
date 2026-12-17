import { Context } from '@deepseek-ai/cordis'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { LlmService } from '@coridis/llm'
import type { StreamChunk } from '@coridis/llm'
import * as anthropic from '../src/index.ts'

async function mount(config: Partial<anthropic.Config> = {}): Promise<Context> {
  const ctx = new Context()
  await ctx.plugin(LlmService)
  await ctx.plugin(anthropic, { model: 'claude-test', baseURL: 'https://anthropic.test', ...config })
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

describe('Anthropic adapter', () => {
  it('maps system, messages, tools, tool_use, and tool_result', async () => {
    vi.stubEnv('ANTHROPIC_API_KEY', 'secret')
    const fetchMock = vi.fn(async () => jsonResponse({
      content: [
        { type: 'text', text: 'Checking.' },
        { type: 'tool_use', id: 'toolu_1', name: 'read', input: { path: 'a.txt' } },
      ],
      stop_reason: 'tool_use',
    }))
    vi.stubGlobal('fetch', fetchMock)
    const ctx = await mount()

    const chunks = await collect(ctx.llm.stream({
      model: 'claude-test',
      messages: [
        { role: 'system', content: 'Be terse.' },
        { role: 'user', content: 'Read a.txt.' },
        {
          role: 'assistant',
          content: [{ type: 'tool-call', id: 'toolu_1', name: 'read', arguments: '{"path":"a.txt"}' }],
        },
        {
          role: 'tool',
          content: [
            { type: 'tool-result', toolCallId: 'toolu_1', content: 'hello' },
            { type: 'tool-result', toolCallId: 'toolu_1', content: 'world', isError: true },
          ],
        },
      ],
      tools: [{
        name: 'read',
        description: 'Read a file.',
        parameters: { type: 'object', properties: { path: { type: 'string' } } },
      }],
    }))

    expect(chunks).toEqual([
      { type: 'text-delta', text: 'Checking.' },
      {
        type: 'tool-call',
        call: {
          type: 'tool-call',
          id: 'toolu_1',
          name: 'read',
          arguments: '{"path":"a.txt"}',
        },
      },
      { type: 'finish', reason: 'tool-calls' },
    ])

    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('https://anthropic.test/v1/messages')
    const headers = init.headers as Record<string, string>
    expect(headers['x-api-key']).toBe('secret')
    expect(headers['anthropic-version']).toBe('2023-06-01')

    const body = JSON.parse(String(init.body)) as {
      system: string
      max_tokens: number
      messages: readonly { role: string; content: readonly Record<string, unknown>[] }[]
      tools: readonly Record<string, unknown>[]
    }
    expect(body.system).toBe('Be terse.')
    expect(body.max_tokens).toBe(8192)
    expect(body.tools).toEqual([{
      name: 'read',
      description: 'Read a file.',
      input_schema: { type: 'object', properties: { path: { type: 'string' } } },
    }])
    expect(body.messages.map(message => message.role)).toEqual(['user', 'assistant', 'user'])
    expect(body.messages[2]?.content).toEqual([
      { type: 'tool_result', tool_use_id: 'toolu_1', content: 'hello' },
      { type: 'tool_result', tool_use_id: 'toolu_1', content: 'world', is_error: true },
    ])
  })

  it('maps max_tokens to a length finish', async () => {
    vi.stubEnv('ANTHROPIC_API_KEY', 'secret')
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({
      content: [{ type: 'text', text: 'partial' }],
      stop_reason: 'max_tokens',
    })))
    const ctx = await mount()

    expect(await collect(ctx.llm.stream({
      model: 'claude-test',
      messages: [{ role: 'user', content: 'write' }],
    }))).toEqual([
      { type: 'text-delta', text: 'partial' },
      { type: 'finish', reason: 'length' },
    ])
  })

  it('requires the API key and surfaces HTTP failures', async () => {
    vi.stubEnv('ANTHROPIC_API_KEY', '')
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    const ctx = await mount()
    await expect(collect(ctx.llm.stream({
      model: 'claude-test',
      messages: [{ role: 'user', content: 'x' }],
    }))).rejects.toThrow(/Anthropic API key is missing: set ANTHROPIC_API_KEY/)
    expect(fetchMock).not.toHaveBeenCalled()

    vi.stubEnv('ANTHROPIC_API_KEY', 'secret')
    vi.stubGlobal('fetch', vi.fn(async () => new Response(
      JSON.stringify({ error: { type: 'authentication_error', message: 'invalid key' } }),
      { status: 401 },
    )))
    await expect(collect(ctx.llm.stream({
      model: 'claude-test',
      messages: [{ role: 'user', content: 'x' }],
    }))).rejects.toThrow(/Anthropic request failed \(401\): invalid key/)
  })
})