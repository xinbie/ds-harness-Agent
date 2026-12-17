import { Context } from '@deepseek-ai/cordis'
import { describe, expect, it } from 'vitest'
import { WebError, WebRuntime } from '../src/index.ts'
import type { Config, WebFetchProvider, WebSearchProvider } from '../src/index.ts'

async function mount(config: Config = {}): Promise<WebRuntime> {
  const ctx = new Context()
  await ctx.plugin(WebRuntime, config)
  return ctx.web
}

const searchProvider: WebSearchProvider = {
  id: 'fake-search',
  async search(request) {
    return { sources: [{ title: 'Hit', url: `https://example.com/?q=${request.query}` }] }
  },
}

const fetchProvider: WebFetchProvider = {
  id: 'fake-fetch',
  async fetch(request) {
    return { url: request.url, title: 'Page', text: 'Body' }
  },
}

describe('WebRuntime', () => {
  it('registers providers and routes requests to the first one', async () => {
    const web = await mount()
    web.registerSearchProvider(searchProvider)
    web.registerFetchProvider(fetchProvider)

    expect(web.providers()).toEqual({ search: ['fake-search'], fetch: ['fake-fetch'] })
    expect(await web.search({ query: 'cordis' })).toEqual({
      sources: [{ title: 'Hit', url: 'https://example.com/?q=cordis' }],
    })
    expect(await web.fetch({ url: 'https://example.com/page' })).toEqual({
      url: 'https://example.com/page',
      title: 'Page',
      text: 'Body',
    })
  })

  it('selects configured providers when several are registered', async () => {
    const web = await mount({ searchProvider: 'second-search', fetchProvider: 'second-fetch' })
    web.registerSearchProvider(searchProvider)
    web.registerSearchProvider({
      id: 'second-search',
      async search() {
        return { sources: [{ title: 'Second', url: 'https://example.com/second' }] }
      },
    })
    web.registerFetchProvider(fetchProvider)
    web.registerFetchProvider({
      id: 'second-fetch',
      async fetch(request) {
        return { url: request.url, text: 'second body' }
      },
    })

    expect(await web.search({ query: 'q' })).toEqual({
      sources: [{ title: 'Second', url: 'https://example.com/second' }],
    })
    expect((await web.fetch({ url: 'https://example.com' })).text).toBe('second body')
  })

  it('fails loudly for ambiguous or missing configured providers', async () => {
    const ambiguous = await mount()
    ambiguous.registerSearchProvider(searchProvider)
    ambiguous.registerSearchProvider({ ...searchProvider, id: 'other-search' })
    ambiguous.registerFetchProvider(fetchProvider)
    ambiguous.registerFetchProvider({ ...fetchProvider, id: 'other-fetch' })

    await expect(ambiguous.search({ query: 'q' })).rejects.toMatchObject({
      code: 'WEB_PROVIDER_AMBIGUOUS',
    })
    await expect(ambiguous.fetch({ url: 'https://example.com' })).rejects.toMatchObject({
      code: 'WEB_PROVIDER_AMBIGUOUS',
    })

    const missing = await mount({ searchProvider: 'missing', fetchProvider: 'missing' })
    await expect(missing.search({ query: 'q' })).rejects.toMatchObject({
      code: 'WEB_PROVIDER_CONFIGURED_MISSING',
    })
    await expect(missing.fetch({ url: 'https://example.com' })).rejects.toMatchObject({
      code: 'WEB_PROVIDER_CONFIGURED_MISSING',
    })
  })

  it('reports unavailable providers with a stable code', async () => {
    const web = await mount()
    await expect(web.search({ query: 'q' })).rejects.toMatchObject({
      name: 'WebError',
      code: 'WEB_PROVIDER_UNAVAILABLE',
    })
    await expect(web.fetch({ url: 'https://example.com' })).rejects.toMatchObject({
      name: 'WebError',
      code: 'WEB_PROVIDER_UNAVAILABLE',
    })
  })

  it('rejects empty and duplicate provider ids', async () => {
    const web = await mount()
    web.registerSearchProvider(searchProvider)
    expect(() => web.registerSearchProvider(searchProvider)).toThrow(/already registered/)
    expect(() => web.registerSearchProvider({ ...searchProvider, id: '  ' }))
      .toThrow(/id must not be empty/)
    expect(() => web.registerFetchProvider({ ...fetchProvider, id: '' }))
      .toThrow(/id must not be empty/)

    try {
      web.registerFetchProvider(fetchProvider)
      web.registerFetchProvider(fetchProvider)
    } catch (error) {
      expect(error).toBeInstanceOf(WebError)
      expect((error as WebError).code).toBe('WEB_DUPLICATE_PROVIDER')
    }
  })

  it('calls a provider by id through searchWith regardless of the configured selection', async () => {
    const web = await mount({ searchProvider: 'first-search' })
    web.registerSearchProvider(searchProvider)
    const secondSearch: WebSearchProvider = {
      id: 'second-search',
      async search() {
        return { sources: [{ title: 'Second', url: 'https://example.com/second' }] }
      },
    }
    web.registerSearchProvider(secondSearch)

    expect(await web.searchWith('fake-search', { query: 'q' })).toEqual({
      sources: [{ title: 'Hit', url: 'https://example.com/?q=q' }],
    })
    expect(await web.searchWith('second-search', { query: 'q' })).toEqual({
      sources: [{ title: 'Second', url: 'https://example.com/second' }],
    })

    await expect(web.searchWith('missing', { query: 'q' })).rejects.toMatchObject({
      code: 'WEB_PROVIDER_CONFIGURED_MISSING',
    })
  })

  it('delegates to the mounted search policy and fails clearly without one', async () => {
    const ctx = new Context()
    await ctx.plugin(WebRuntime, { searchProvider: 'policy' })

    await expect(ctx.web.search({ query: 'q' })).rejects.toMatchObject({
      code: 'WEB_PROVIDER_CONFIGURED_MISSING',
      message: 'searchProvider "policy" is configured but no search policy is mounted',
    })

    ctx.provide('searchPolicy', {
      async search() {
        return { sources: [{ title: 'Policy', url: 'https://example.com/policy' }] }
      },
      snapshot: () => ({}),
    })
    expect(await ctx.web.search({ query: 'q' })).toEqual({
      sources: [{ title: 'Policy', url: 'https://example.com/policy' }],
    })
  })

  it('calls a fetch provider by id through fetchWith', async () => {
    const web = await mount()
    web.registerFetchProvider(fetchProvider)
    web.registerFetchProvider({
      id: 'second-fetch',
      async fetch(request) {
        return { url: request.url, text: 'second body' }
      },
    })

    expect((await web.fetchWith('second-fetch', { url: 'https://example.com' })).text)
      .toBe('second body')
    await expect(web.fetchWith('missing', { url: 'https://example.com' })).rejects.toMatchObject({
      code: 'WEB_PROVIDER_CONFIGURED_MISSING',
    })
  })

  it('delegates fetches to the mounted fetch policy and fails clearly without one', async () => {
    const ctx = new Context()
    await ctx.plugin(WebRuntime, { fetchProvider: 'policy' })

    await expect(ctx.web.fetch({ url: 'https://example.com' })).rejects.toMatchObject({
      code: 'WEB_PROVIDER_CONFIGURED_MISSING',
      message: 'fetchProvider "policy" is configured but no fetch policy is mounted',
    })

    ctx.provide('fetchPolicy', {
      async fetch(request) {
        return { url: request.url, text: 'Policy body' }
      },
      snapshot: () => ({}),
    })
    expect(await ctx.web.fetch({ url: 'https://example.com' })).toEqual({
      url: 'https://example.com',
      text: 'Policy body',
    })
  })

  it('reads the optional policy services from a scoped caller without inject', async () => {
    const ctx = new Context()
    await ctx.plugin(WebRuntime, { searchProvider: 'policy', fetchProvider: 'policy' })

    await ctx.plugin({
      name: 'fake-policies',
      inject: ['web'],
      apply(scoped: Context) {
        scoped.provide('searchPolicy', {
          async search() {
            return { sources: [{ title: 'Scoped search', url: 'https://example.com/s' }] }
          },
          snapshot: () => ({}),
        })
        scoped.provide('fetchPolicy', {
          async fetch(request: { readonly url: string }) {
            return { url: request.url, text: 'Scoped fetch' }
          },
          snapshot: () => ({}),
        })
      },
    })

    let searchResult: unknown
    let fetchResult: unknown
    let failure: unknown
    await ctx.plugin({
      name: 'scoped-caller',
      inject: ['web'],
      async apply(scoped: Context) {
        try {
          searchResult = await scoped.web.search({ query: 'q' })
          fetchResult = await scoped.web.fetch({ url: 'https://example.com' })
        } catch (error) {
          failure = error
        }
      },
    })

    expect(failure).toBeUndefined()
    expect(searchResult).toEqual({
      sources: [{ title: 'Scoped search', url: 'https://example.com/s' }],
    })
    expect(fetchResult).toEqual({ url: 'https://example.com', text: 'Scoped fetch' })
  })

  it('unregisters providers through their disposers', async () => {
    const web = await mount()
    const dispose = web.registerSearchProvider(searchProvider)
    dispose()
    expect(web.providers().search).toEqual([])
    await expect(web.search({ query: 'q' })).rejects.toThrow(/no web search provider is registered/)
  })

  it('passes optional summaries through unchanged', async () => {
    const web = await mount()
    web.registerSearchProvider({
      id: 'summary-search',
      async search() {
        return {
          sources: [{
            title: 'Summary',
            url: 'https://example.com/summary',
            snippet: 'Short.',
            summary: 'Longer text for the model.',
          }],
        }
      },
    })

    expect(await web.search({ query: 'q' })).toEqual({
      sources: [{
        title: 'Summary',
        url: 'https://example.com/summary',
        snippet: 'Short.',
        summary: 'Longer text for the model.',
      }],
    })
  })

  it('preserves structured execution errors and their details', async () => {
    const web = await mount()
    const cause = new Error('socket closed')
    web.registerSearchProvider({
      id: 'failing-search',
      async search() {
        throw new WebError('WEB_RATE_LIMITED', 'slow down', { status: 429, cause })
      },
    })

    const error = await web.search({ query: 'q' }).catch((failure: unknown) => failure)
    expect(error).toBeInstanceOf(WebError)
    expect(error).toMatchObject({
      code: 'WEB_RATE_LIMITED',
      message: 'slow down',
      details: { status: 429, cause },
    })
    expect((error as WebError).cause).toBe(cause)
  })
})
