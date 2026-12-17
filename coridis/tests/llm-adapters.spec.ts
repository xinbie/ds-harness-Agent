import { Context } from '@deepseek-ai/cordis'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { LlmService } from '@coridis/llm'
import type { StreamChunk } from '@coridis/llm'
import * as anthropic from '@coridis/llm-anthropic'
import * as gemini from '@coridis/llm-gemini'
import * as openai from '@coridis/llm-openai'

async function collect(stream: AsyncIterable<StreamChunk>): Promise<StreamChunk[]> {
  const chunks: StreamChunk[] = []
  for await (const chunk of stream) chunks.push(chunk)
  return chunks
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

describe('multi-vendor model adapters', () => {
  it('registers three native adapters and routes by model id', async () => {
    vi.stubEnv('OPENAI_API_KEY', 'o')
    vi.stubEnv('ANTHROPIC_API_KEY', 'a')
    vi.stubEnv('GEMINI_API_KEY', 'g')

    const fetchMock = vi.fn(async (url: string | URL) => {
      const target = String(url)
      if (target.includes('openai.test')) {
        return new Response(JSON.stringify({
          choices: [{ message: { content: 'openai reply' }, finish_reason: 'stop' }],
        }), { status: 200 })
      }
      if (target.includes('anthropic.test')) {
        return new Response(JSON.stringify({
          content: [{ type: 'text', text: 'anthropic reply' }],
          stop_reason: 'end_turn',
        }), { status: 200 })
      }
      return new Response(JSON.stringify({
        candidates: [{
          content: { role: 'model', parts: [{ text: 'gemini reply' }] },
          finishReason: 'STOP',
        }],
      }), { status: 200 })
    })
    vi.stubGlobal('fetch', fetchMock)

    const ctx = new Context()
    await ctx.plugin(LlmService)
    await ctx.plugin(openai, { model: 'gpt-test', baseURL: 'https://openai.test/v1' })
    await ctx.plugin(anthropic, { model: 'claude-test', baseURL: 'https://anthropic.test' })
    await ctx.plugin(gemini, { model: 'gemini-test', baseURL: 'https://gemini.test' })

    expect(ctx.llm.listAdapters()).toEqual(['openai', 'anthropic', 'gemini'])
    expect(ctx.llm.models()).toEqual(['gpt-test', 'claude-test', 'gemini-test'])

    const request = {
      messages: [{ role: 'user' as const, content: 'hello' }],
    }
    expect(await collect(ctx.llm.stream({ model: 'gpt-test', ...request })))
      .toContainEqual({ type: 'text-delta', text: 'openai reply' })
    expect(await collect(ctx.llm.stream({ model: 'claude-test', ...request })))
      .toContainEqual({ type: 'text-delta', text: 'anthropic reply' })
    expect(await collect(ctx.llm.stream({ model: 'gemini-test', ...request })))
      .toContainEqual({ type: 'text-delta', text: 'gemini reply' })

    const urls = fetchMock.mock.calls.map(call => String(call[0]))
    expect(urls.some(url => url.endsWith('/chat/completions'))).toBe(true)
    expect(urls.some(url => url.endsWith('/v1/messages'))).toBe(true)
    expect(urls.some(url => url.includes(':generateContent'))).toBe(true)
  })
})