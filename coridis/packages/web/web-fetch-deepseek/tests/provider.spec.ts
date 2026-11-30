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
    baseURL: 'https://deepseek.test/',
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
  vi.stubEnv('DEEPSEEK_API_KEY', 'secret')
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

describe('web-fetch-deepseek provider', () => {
  it('sends the documented request and maps the response', async () => {
    const fetchMock = vi.fn(async () => jsonResponse({
      title: 'Example article',
      content: '# Example\n\nBody.',
    }))
    vi.stubGlobal('fetch', fetchMock)
    const fetchPage = provider()

    expect(fetchPage.id).toBe('deepseek')
    expect(await fetchPage.fetch({ url: 'https://example.com/article' })).toEqual({
      url: 'https://example.com/article',
      title: 'Example article',
      text: '# Example\n\nBody.',
    })

    const call = fetchMock.mock.calls[0] as unknown as readonly unknown[]
    expect(call[0]).toBe('https://deepseek.test/v1/tools/fetch')
    const init = requestInit(call)
    expect(init.method).toBe('POST')
    expect(init.headers).toMatchObject({
      authorization: 'Bearer secret',
      'content-type': 'application/json',
    })
    expect(JSON.parse(String(init.body))).toEqual({ url: 'https://example.com/article' })
    expect(String(init.body)).not.toContain('secret')
  })

  it('requires the API key before issuing a request', async () => {
    vi.stubEnv('DEEPSEEK_API_KEY', '')
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)

    await expect(provider().fetch({ url: 'https://example.com' })).rejects.toMatchObject({
      name: 'WebError',
      code: 'WEB_UNAUTHORIZED',
      message: 'DeepSeek API key is missing: set DEEPSEEK_API_KEY',
    })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('maps non-retryable HTTP failures to stable codes', async () => {
    const cases = [
      [400, 'WEB_INVALID_REQUEST'],
      [401, 'WEB_UNAUTHORIZED'],
      [402, 'WEB_QUOTA_EXCEEDED'],
      [403, 'WEB_UPSTREAM_ERROR'],
      [404, 'WEB_UPSTREAM_ERROR'],
      [413, 'WEB_INVALID_REQUEST'],
    ] as const

    for (const [status, code] of cases) {
      const fetchMock = vi.fn(async () => new Response(
        JSON.stringify({ error: { message: 'upstream detail' } }),
        { status, headers: { 'content-type': 'application/json' } },
      ))
      vi.stubGlobal('fetch', fetchMock)

      await expect(provider({ maxRetries: 3 }).fetch({ url: 'https://example.com' }))
        .rejects.toMatchObject({ code, details: { status } })
      expect(fetchMock).toHaveBeenCalledTimes(1)
    }
  })

  it('includes the failing URL in HTTP error messages', async () => {
    const fetchMock = vi.fn(async () => new Response(
      JSON.stringify({ error: { message: 'failed to fetch URL', type: 'api_error', param: null, code: 'api_error' } }),
      { status: 404, headers: { 'content-type': 'application/json' } },
    ))
    vi.stubGlobal('fetch', fetchMock)

    await expect(provider().fetch({ url: 'https://blocked.example/path' }))
      .rejects.toMatchObject({
        code: 'WEB_UPSTREAM_ERROR',
        details: { status: 404 },
        message: 'DeepSeek fetch failed (404) for https://blocked.example/path: failed to fetch URL',
      })
  })

  it('retries 429 and succeeds', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response('slow down', {
        status: 429,
        headers: { 'retry-after': '0' },
      }))
      .mockResolvedValueOnce(jsonResponse({ title: 'Recovered', content: 'Body.' }))
    vi.stubGlobal('fetch', fetchMock)

    expect(await provider({ maxRetries: 1 }).fetch({ url: 'https://example.com' })).toEqual({
      url: 'https://example.com',
      title: 'Recovered',
      text: 'Body.',
    })
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('retries 500 and stops after maxRetries', async () => {
    const fetchMock = vi.fn(async () => new Response('oops', {
      status: 500,
      headers: { 'retry-after': '0' },
    }))
    vi.stubGlobal('fetch', fetchMock)

    await expect(provider({ maxRetries: 1 }).fetch({ url: 'https://example.com' }))
      .rejects.toMatchObject({ code: 'WEB_UPSTREAM_ERROR', details: { status: 500 } })
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('reports invalid JSON as an upstream error without retrying', async () => {
    const fetchMock = vi.fn(async () => new Response('<html>not json</html>', { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)

    await expect(provider({ maxRetries: 1 }).fetch({ url: 'https://example.com' }))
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

    await expect(provider({ timeoutMs: 10 }).fetch({ url: 'https://example.com' }))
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
    const pending = provider({ timeoutMs: 5_000 }).fetch({
      url: 'https://example.com',
      signal: controller.signal,
    })
    controller.abort()

    await expect(pending).rejects.toMatchObject({ code: 'WEB_TIMEOUT' })
  })
})