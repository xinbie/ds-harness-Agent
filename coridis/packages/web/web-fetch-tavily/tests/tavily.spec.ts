import { Context } from '@deepseek-ai/cordis'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { WebRuntime } from '@coridis/web'
import * as tavily from '../src/index.ts'

async function mount(): Promise<WebRuntime> {
  const ctx = new Context()
  await ctx.plugin(WebRuntime)
  await ctx.plugin(tavily, { baseURL: 'https://tavily.test/' })
  return ctx.web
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

describe('web-fetch-tavily provider', () => {
  it('maps the neutral request to Extract and back', async () => {
    vi.stubEnv('TAVILY_API_KEY', 'secret')
    const fetchMock = vi.fn(async () => jsonResponse({
      results: [{
        url: 'https://example.com/article',
        raw_content: 'Extracted article content.',
      }],
      failed_results: [],
    }))
    vi.stubGlobal('fetch', fetchMock)
    const web = await mount()

    expect(await web.fetch({ url: 'https://example.com/article' })).toEqual({
      url: 'https://example.com/article',
      text: 'Extracted article content.',
    })

    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('https://tavily.test/extract')
    expect(JSON.parse(String(init.body))).toEqual({
      api_key: 'secret',
      urls: ['https://example.com/article'],
      extract_depth: 'basic',
      include_images: false,
    })
  })

  it('keeps a non-empty title when Tavily returns one', async () => {
    vi.stubEnv('TAVILY_API_KEY', 'secret')
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({
      results: [{
        url: 'https://example.com/article',
        title: '  ',
        raw_content: 'Body.',
      }],
    })))
    const web = await mount()

    expect(await web.fetch({ url: 'https://example.com/article' })).toEqual({
      url: 'https://example.com/article',
      text: 'Body.',
    })
  })

  it('requires the API key before issuing a request', async () => {
    vi.stubEnv('TAVILY_API_KEY', '')
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    const web = await mount()

    await expect(web.fetch({ url: 'https://example.com' }))
      .rejects.toThrow(/Tavily API key is missing: set TAVILY_API_KEY/)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('reports failed URLs with Tavily reason', async () => {
    vi.stubEnv('TAVILY_API_KEY', 'secret')
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({
      results: [],
      failed_results: [{
        url: 'https://example.com/blocked',
        error: 'Failed to retrieve content',
      }],
    })))
    const web = await mount()

    await expect(web.fetch({ url: 'https://example.com/blocked' }))
      .rejects.toThrow(/Tavily extract failed for https:\/\/example\.com\/blocked: Failed to retrieve content/)
  })

  it('reports HTTP and JSON failures', async () => {
    vi.stubEnv('TAVILY_API_KEY', 'secret')
    vi.stubGlobal('fetch', vi.fn(async () => new Response('denied', { status: 401 })))
    const web = await mount()
    await expect(web.fetch({ url: 'https://example.com' }))
      .rejects.toThrow(/Tavily extract failed \(401\): denied/)

    vi.stubGlobal('fetch', vi.fn(async () => new Response('<html>', { status: 200 })))
    await expect(web.fetch({ url: 'https://example.com' })).rejects.toThrow(/invalid JSON/)
  })
})