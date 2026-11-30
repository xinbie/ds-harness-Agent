import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Config } from '../src/index.ts'
import { createProvider } from '../src/provider.ts'

function jsonResponse(
  body: unknown,
  status = 200,
  headers: Record<string, string> = {},
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  })
}

function provider(config: Config = {}) {
  return createProvider({
    baseURL: 'https://serper.test/',
    timeoutMs: 1_000,
    maxRetries: 0,
    ...config,
  })
}

function requestInit(call: readonly unknown[] | undefined): RequestInit {
  const init = call?.[1]
  if (typeof init !== 'object' || init === null) throw new Error('missing fetch init')
  return init as RequestInit
}

beforeEach(() => {
  vi.stubEnv('SERPER_API_KEY', 'secret')
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

describe('web-search-serper provider', () => {
  it('sends the documented request with X-API-KEY and maps the response', async () => {
    const fetchMock = vi.fn(async () => jsonResponse({
      organic: [{ title: 'Hit', link: 'https://example.com/1', snippet: 'Snippet.' }],
    }))
    vi.stubGlobal('fetch', fetchMock)
    const search = provider()

    expect(search.id).toBe('serper')
    expect(await search.search({ query: 'cordis docs', maxResults: 5 })).toEqual({
      sources: [{ title: 'Hit', url: 'https://example.com/1', snippet: 'Snippet.' }],
    })

    const call = fetchMock.mock.calls[0] as unknown as readonly unknown[]
    expect(call[0]).toBe('https://serper.test/search')
    const init = requestInit(call)
    expect(init.method).toBe('POST')
    expect(init.headers).toMatchObject({
      'x-api-key': 'secret',
      'content-type': 'application/json',
    })
    expect(JSON.parse(String(init.body))).toEqual({ q: 'cordis docs', num: 5 })
    expect(String(init.body)).not.toContain('secret')
  })

  it('defaults num to 10', async () => {
    const fetchMock = vi.fn(async () => jsonResponse({ organic: [] }))
    vi.stubGlobal('fetch', fetchMock)
    await provider().search({ query: 'q' })

    const init = requestInit(fetchMock.mock.calls[0] as unknown as readonly unknown[])
    expect(JSON.parse(String(init.body)).num).toBe(10)
  })

  it('requires the API key before issuing a request', async () => {
    vi.stubEnv('SERPER_API_KEY', '')
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)

    await expect(provider().search({ query: 'q' })).rejects.toMatchObject({
      name: 'WebError',
      code: 'WEB_UNAUTHORIZED',
      message: 'Serper API key is missing: set SERPER_API_KEY',
    })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('maps non-retryable HTTP failures to stable codes', async () => {
    const cases = [
      [400, 'WEB_INVALID_REQUEST'],
      [401, 'WEB_UNAUTHORIZED'],
      [402, 'WEB_QUOTA_EXCEEDED'],
      [403, 'WEB_UNAUTHORIZED'],
      [413, 'WEB_INVALID_REQUEST'],
    ] as const

    for (const [status, code] of cases) {
      const fetchMock = vi.fn(async () => new Response(
        JSON.stringify({ message: 'upstream detail' }),
        { status, headers: { 'content-type': 'application/json' } },
      ))
      vi.stubGlobal('fetch', fetchMock)

      await expect(provider({ maxRetries: 3 }).search({ query: 'q' }))
        .rejects.toMatchObject({ code, details: { status } })
      expect(fetchMock).toHaveBeenCalledTimes(1)
    }
  })

  it('retries 429 and succeeds', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response('{"message":"slow down"}', {
        status: 429,
        headers: { 'retry-after': '0' },
      }))
      .mockResolvedValueOnce(jsonResponse({
        organic: [{ title: 'Recovered', link: 'https://example.com/1' }],
      }))
    vi.stubGlobal('fetch', fetchMock)

    expect(await provider({ maxRetries: 1 }).search({ query: 'q' })).toEqual({
      sources: [{ title: 'Recovered', url: 'https://example.com/1' }],
    })
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('retries 500 and stops after maxRetries', async () => {
    const fetchMock = vi.fn(async () => new Response('oops', {
      status: 500,
      headers: { 'retry-after': '0' },
    }))
    vi.stubGlobal('fetch', fetchMock)

    await expect(provider({ maxRetries: 1 }).search({ query: 'q' }))
      .rejects.toMatchObject({ code: 'WEB_UPSTREAM_ERROR', details: { status: 500 } })
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('reports invalid JSON as an upstream error without retrying', async () => {
    const fetchMock = vi.fn(async () => new Response('<html>not json</html>', { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)

    await expect(provider({ maxRetries: 1 }).search({ query: 'q' }))
      .rejects.toMatchObject({ code: 'WEB_UPSTREAM_ERROR' })
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('maps an expired attempt to WEB_TIMEOUT', async () => {
    const fetchMock = vi.fn((_url: string, init?: RequestInit) => new Promise<Response>(
      (_resolve, reject) => {
        const signal = init?.signal
        if (signal === undefined) {
          reject(new Error('missing abort signal'))
          return
        }
        signal.addEventListener('abort', () => reject(signal.reason), { once: true })
      },
    ))
    vi.stubGlobal('fetch', fetchMock)

    await expect(provider({ timeoutMs: 10 }).search({ query: 'q' }))
      .rejects.toMatchObject({ code: 'WEB_TIMEOUT' })
  })

  it('maps caller cancellation to WEB_TIMEOUT', async () => {
    const fetchMock = vi.fn((_url: string, init?: RequestInit) => new Promise<Response>(
      (_resolve, reject) => {
        const signal = init?.signal
        if (signal === undefined) {
          reject(new Error('missing abort signal'))
          return
        }
        signal.addEventListener('abort', () => reject(signal.reason), { once: true })
      },
    ))
    vi.stubGlobal('fetch', fetchMock)

    const controller = new AbortController()
    const pending = provider({ timeoutMs: 5_000 }).search({
      query: 'q',
      signal: controller.signal,
    })
    controller.abort()

    await expect(pending).rejects.toMatchObject({ code: 'WEB_TIMEOUT' })
  })
})