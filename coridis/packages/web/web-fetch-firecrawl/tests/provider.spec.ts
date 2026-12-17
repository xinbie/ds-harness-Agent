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
    baseURL: 'https://firecrawl.test/',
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

const scrapeOk = {
  success: true,
  data: {
    markdown: '# Page\n\nBody.',
    metadata: { title: 'Title', sourceURL: 'https://example.com/final' },
  },
}

beforeEach(() => {
  vi.stubEnv('FIRECRAWL_API_KEY', 'secret')
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

describe('web-fetch-firecrawl provider', () => {
  it('sends the v2 scrape request and maps the response', async () => {
    const fetchMock = vi.fn(async () => jsonResponse(scrapeOk))
    vi.stubGlobal('fetch', fetchMock)
    const fetchPage = provider()

    expect(fetchPage.id).toBe('firecrawl')
    expect(await fetchPage.fetch({ url: 'https://example.com/start' })).toEqual({
      url: 'https://example.com/final',
      title: 'Title',
      text: '# Page\n\nBody.',
    })

    const call = fetchMock.mock.calls[0] as unknown as readonly unknown[]
    expect(call[0]).toBe('https://firecrawl.test/v2/scrape')
    const init = requestInit(call)
    expect(init.method).toBe('POST')
    expect(init.headers).toMatchObject({
      authorization: 'Bearer secret',
      'content-type': 'application/json',
    })
    expect(JSON.parse(String(init.body))).toEqual({
      url: 'https://example.com/start',
      formats: ['markdown'],
      onlyMainContent: true,
      removeBase64Images: true,
    })
  })

  it('requires the API key before issuing a request', async () => {
    vi.stubEnv('FIRECRAWL_API_KEY', '')
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)

    await expect(provider().fetch({ url: 'https://example.com' })).rejects.toMatchObject({
      name: 'WebError',
      code: 'WEB_UNAUTHORIZED',
      message: 'Firecrawl API key is missing: set FIRECRAWL_API_KEY',
    })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('maps non-retryable HTTP failures', async () => {
    const cases = [
      [400, 'WEB_INVALID_REQUEST'],
      [401, 'WEB_UNAUTHORIZED'],
      [402, 'WEB_QUOTA_EXCEEDED'],
      [403, 'WEB_UNAUTHORIZED'],
      [413, 'WEB_INVALID_REQUEST'],
    ] as const

    for (const [status, errorCode] of cases) {
      const fetchMock = vi.fn(async () => jsonResponse(
        { success: false, error: 'upstream detail' },
        status,
      ))
      vi.stubGlobal('fetch', fetchMock)

      await expect(provider({ maxRetries: 3 }).fetch({ url: 'https://example.com' }))
        .rejects.toMatchObject({ code: errorCode, details: { status } })
      expect(fetchMock).toHaveBeenCalledTimes(1)
    }
  })

  it('retries 429 and succeeds', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(jsonResponse({ success: false, error: 'slow down' }, 429, {
        'retry-after': '0',
      }))
      .mockResolvedValueOnce(jsonResponse(scrapeOk))
    vi.stubGlobal('fetch', fetchMock)

    expect((await provider({ maxRetries: 1 }).fetch({ url: 'https://example.com' })).text)
      .toBe('# Page\n\nBody.')
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('retries 5xx and stops after maxRetries', async () => {
    const fetchMock = vi.fn(async () => jsonResponse({ error: 'oops' }, 500, {
      'retry-after': '0',
    }))
    vi.stubGlobal('fetch', fetchMock)

    await expect(provider({ maxRetries: 1 }).fetch({ url: 'https://example.com' }))
      .rejects.toMatchObject({ code: 'WEB_UPSTREAM_ERROR', details: { status: 500 } })
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('reports invalid JSON and timeouts', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('<html>', { status: 200 })))
    await expect(provider({ maxRetries: 1 }).fetch({ url: 'https://example.com' }))
      .rejects.toMatchObject({ code: 'WEB_UPSTREAM_ERROR' })

    const hanging = vi.fn((_url: string, init?: RequestInit) => new Promise<Response>(
      (_resolve, reject) => {
        const signal = init?.signal
        if (signal === undefined) {
          reject(new Error('missing abort signal'))
          return
        }
        signal.addEventListener('abort', () => reject(signal.reason), { once: true })
      },
    ))
    vi.stubGlobal('fetch', hanging)
    await expect(provider({ timeoutMs: 10 }).fetch({ url: 'https://example.com' }))
      .rejects.toMatchObject({ code: 'WEB_TIMEOUT' })
  })

  it('maps caller cancellation to WEB_TIMEOUT', async () => {
    const hanging = vi.fn((_url: string, init?: RequestInit) => new Promise<Response>(
      (_resolve, reject) => {
        const signal = init?.signal
        if (signal === undefined) {
          reject(new Error('missing abort signal'))
          return
        }
        signal.addEventListener('abort', () => reject(signal.reason), { once: true })
      },
    ))
    vi.stubGlobal('fetch', hanging)

    const controller = new AbortController()
    const pending = provider({ timeoutMs: 5_000 }).fetch({
      url: 'https://example.com',
      signal: controller.signal,
    })
    controller.abort()
    await expect(pending).rejects.toMatchObject({ code: 'WEB_TIMEOUT' })
  })
})