import { Context } from '@deepseek-ai/cordis'
import { describe, expect, it, vi } from 'vitest'
import { WebRuntime } from '@coridis/web'
import type { WebSearchRequest, WebSearchResult } from '@coridis/web'
import * as webSearchMulti from '../src/index.ts'

type Fake = (request: WebSearchRequest) => Promise<WebSearchResult>

async function mount(options: {
  backends?: readonly string[]
  tolerateFailures?: boolean
  fakes?: Readonly<Record<string, Fake>>
} = {}): Promise<Context> {
  const ctx = new Context()
  await ctx.plugin(WebRuntime, { searchProvider: 'multi' })

  const fakes = options.fakes ?? {
    a: async () => ({
      sources: [
        { title: 'Shared', url: 'https://example.com/shared', snippet: 'From a.' },
      ],
    }),
    b: async () => ({
      sources: [
        { title: 'Shared', url: 'https://example.com/shared#frag', summary: 'From b.' },
        { title: 'B only', url: 'https://example.com/b' },
      ],
    }),
    c: async () => ({
      sources: [{ title: 'C only', url: 'https://example.com/c' }],
    }),
  }
  const spies: Record<string, Fake> = {}
  for (const [id, fn] of Object.entries(fakes)) {
    const spy = vi.fn(fn)
    spies[id] = spy
    ctx.web.registerSearchProvider({ id, search: spy })
  }

  await ctx.plugin(webSearchMulti, {
    backends: options.backends ?? ['a', 'b', 'c'],
    ...(options.tolerateFailures === undefined ? {} : { tolerateFailures: options.tolerateFailures }),
  })
  return ctx
}

describe('web-search-multi provider', () => {
  it('fans one request out to every backend and merges with dedupe', async () => {
    const ctx = await mount()

    const result = await ctx.web.search({ query: 'q', maxResults: 5 })

    expect(result.sources).toEqual([
      { title: 'Shared', url: 'https://example.com/shared', snippet: 'From a.', summary: 'From b.' },
      { title: 'B only', url: 'https://example.com/b' },
      { title: 'C only', url: 'https://example.com/c' },
    ])
    expect(ctx.web.providers().search).toEqual(['a', 'b', 'c', 'multi'])
  })

  it('tolerates one failing backend and returns the rest', async () => {
    const boom = new Error('c exploded')
    const ctx = await mount({
      fakes: {
        a: async () => ({ sources: [{ title: 'A', url: 'https://example.com/a' }] }),
        b: async () => ({ sources: [] }),
        c: async () => { throw boom },
      },
    })

    expect(await ctx.web.search({ query: 'q' })).toEqual({
      sources: [{ title: 'A', url: 'https://example.com/a' }],
    })
  })

  it('fails fast when tolerateFailures is false', async () => {
    const boom = new Error('c exploded')
    const ctx = await mount({
      tolerateFailures: false,
      fakes: {
        a: async () => ({ sources: [] }),
        b: async () => ({ sources: [] }),
        c: async () => { throw boom },
      },
    })

    await expect(ctx.web.search({ query: 'q' })).rejects.toBe(boom)
  })

  it('aggregates an all-backend failure into one WebError', async () => {
    const ctx = await mount({
      fakes: {
        a: async () => { throw new Error('a down') },
        b: async () => { throw new Error('b down') },
        c: async () => { throw new Error('c down') },
      },
    })

    await expect(ctx.web.search({ query: 'q' })).rejects.toMatchObject({
      name: 'WebError',
      code: 'WEB_UPSTREAM_ERROR',
    })
    await expect(ctx.web.search({ query: 'q' })).rejects.toThrow(
      /all web search backends failed \(a, b, c\): a: a down; b: b down; c: c down/,
    )
  })

  it('rejects a backend list that contains its own id', async () => {
    const ctx = new Context()
    await ctx.plugin(WebRuntime)
    await expect(ctx.plugin(webSearchMulti, { id: 'multi', backends: ['multi'] }))
      .rejects.toThrow(/must not contain its own id/)
  })

  it('returns an empty result when every backend succeeds without hits', async () => {
    const ctx = await mount({
      fakes: {
        a: async () => ({ sources: [] }),
        b: async () => ({ sources: [] }),
        c: async () => ({ sources: [] }),
      },
    })

    expect(await ctx.web.search({ query: 'nothing' })).toEqual({ sources: [] })
  })
})