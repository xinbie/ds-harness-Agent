import { Context } from '@deepseek-ai/cordis'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { LlmService } from '@coridis/llm'
import type { StreamChunk } from '@coridis/llm'
import * as gemini from '../src/index.ts'

async function mount(config: Partial<gemini.Config> = {}): Promise<Context> {
  const ctx = new Context()
  await ctx.plugin(LlmService)
  await ctx.plugin(gemini, { model: 'gemini-test', baseURL: 'https://gemini.test', ...config })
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

describe('Gemini adapter', () => {
  it('maps system, contents, function calls, and responses', async () => {
    vi.stubEnv('GEMINI_API_KEY', 'secret')
    const fetchMock = vi.fn(async () => jsonResponse({
      candidates: [{
        content: {
          role: 'model',
          parts: [
            { text: 'Checking.' },
            { functionCall: { name: 'read', args: { path: 'a.txt' } } },
          ],
        },
        finishReason: 'STOP',
      }],
    }))
    vi.stubGlobal('fetch', fetchMock)
    const ctx = await mount()

    const chunks = await collect(ctx.llm.stream({
      model: 'gemini-test',
      messages: [
        { role: 'system', content: 'Be terse.' },
        { role: 'user', content: 'Read a.txt.' },
        {
          role: 'assistant',
          content: [{ type: 'tool-call', id: 'call-1', name: 'read', arguments: '{"path":"a.txt"}' }],
        },
        {
          role: 'tool',
          content: [{ type: 'tool-result', toolCallId: 'call-1', content: 'hello' }],
        },
      ],
      tools: [{
        name: 'read',
        description: 'Read a file.',
        parameters: {
          type: 'object',
          additionalProperties: false,
          properties: { path: { type: 'string' } },
          required: ['path'],
        },
      }],
    }))

    expect(chunks).toEqual([
      { type: 'text-delta', text: 'Checking.' },
      {
        type: 'tool-call',
        call: {
          type: 'tool-call',
          id: 'gemini-call-1',
          name: 'read',
          arguments: '{"path":"a.txt"}',
        },
      },
      { type: 'finish', reason: 'tool-calls' },
    ])

    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('https://gemini.test/v1beta/models/gemini-test:generateContent')
    expect((init.headers as Record<string, string>)['x-goog-api-key']).toBe('secret')

    const body = JSON.parse(String(init.body)) as {
      systemInstruction: { parts: readonly { text: string }[] }
      contents: readonly { role: string; parts: readonly Record<string, unknown>[] }[]
      tools: readonly { functionDeclarations: readonly Record<string, unknown>[] }[]
    }
    expect(body.systemInstruction.parts).toEqual([{ text: 'Be terse.' }])
    expect(body.contents.map(content => content.role)).toEqual(['user', 'model', 'user'])
    expect(body.contents[1]?.parts).toEqual([{ functionCall: { name: 'read', args: { path: 'a.txt' } } }])
    expect(body.contents[2]?.parts).toEqual([
      { functionResponse: { name: 'read', response: { content: 'hello' } } },
    ])
    expect(body.tools[0]?.functionDeclarations[0]).toEqual({
      name: 'read',
      description: 'Read a file.',
      parameters: {
        type: 'object',
        properties: { path: { type: 'string' } },
        required: ['path'],
      },
    })
  })

  it('maps MAX_TOKENS to a length finish', async () => {
    vi.stubEnv('GEMINI_API_KEY', 'secret')
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({
      candidates: [{
        content: { role: 'model', parts: [{ text: 'partial' }] },
        finishReason: 'MAX_TOKENS',
      }],
    })))
    const ctx = await mount()

    expect(await collect(ctx.llm.stream({
      model: 'gemini-test',
      messages: [{ role: 'user', content: 'write' }],
    }))).toEqual([
      { type: 'text-delta', text: 'partial' },
      { type: 'finish', reason: 'length' },
    ])
  })

  it('requires the API key and surfaces HTTP failures', async () => {
    vi.stubEnv('GEMINI_API_KEY', '')
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    const ctx = await mount()
    await expect(collect(ctx.llm.stream({
      model: 'gemini-test',
      messages: [{ role: 'user', content: 'x' }],
    }))).rejects.toThrow(/Gemini API key is missing: set GEMINI_API_KEY/)
    expect(fetchMock).not.toHaveBeenCalled()

    vi.stubEnv('GEMINI_API_KEY', 'secret')
    vi.stubGlobal('fetch', vi.fn(async () => new Response(
      JSON.stringify({ error: { message: 'quota exceeded', status: 'RESOURCE_EXHAUSTED' } }),
      { status: 429 },
    )))
    await expect(collect(ctx.llm.stream({
      model: 'gemini-test',
      messages: [{ role: 'user', content: 'x' }],
    }))).rejects.toThrow(/Gemini request failed \(429\): quota exceeded/)
  })
})