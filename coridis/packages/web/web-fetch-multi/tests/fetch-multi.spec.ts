import { Context } from '@deepseek-ai/cordis'
import { describe, expect, it, vi } from 'vitest'
import { WebRuntime } from '@coridis/web'
import type { WebFetchRequest, WebFetchResult } from '@coridis/web'
import * as fetchMulti from '../src/index.ts'

type Fake = (request: WebFetchRequest) => Promise<WebFetchResult>

async function mount(options: {
  fakes?: Readonly<Record<string, Fake>>
  tolerateFailures?: boolean
} = {}): Promise<Context> {
  const ctx = new Context()
  await ctx.plugin(WebRuntime, { fetchProvider: 'multi' })

  const fakes = options.fakes ?? {
    a: async (request) => ({ url: request.url, title: 'A', text: 'short' }),
    b: async (request) => ({ url: request.url, title: 'B', text: 'x'.repeat(500) }),
    c: async (request) => ({ url: request.url, text: 'c' }),
  }
  for (const [id, fn] of Object.entries(fakes)) {
    const spy = vi.fn(fn)
    ctx.web.registerFetchProvider({ id, fetch: spy })
  }

  await ctx.plugin(fetchMulti, {
    backends: Object.keys(fakes),
    ...(options.tolerateFailures === undefined ? {} : { tolerateFailures: options.tolerateFailures }),
  })
  return ctx
}

describe('web-fetch-multi provider', () => {
  it('fans one URL out to every extractor and keeps the richest result', async () => {
    const ctx = await mount()

    const result = await ctx.web.fetch({ url: 'https://example.com/page' })

    expect(result.text).toHaveLength(500)
    expect(result.title).toBe('B')
    expect(ctx.web.providers().fetch).toContain('multi')
  })

  it('tolerates one failing extractor', async () => {
    const ctx = await mount({
      fakes: {
        a: async (request) => ({ url: request.url, text: 'body' }),
        c: async () => { throw new Error('c exploded') },
      },
    })

    expect((await ctx.web.fetch({ url: 'https://example.com' })).text).toBe('body')
  })

  it('fails fast when tolerateFailures is false', async () => {
    const boom = new Error('c exploded')
    const ctx = await mount({
      tolerateFailures: false,
      fakes: {
        a: async (request) => ({ url: request.url, text: 'body' }),
        c: async () => { throw boom },
      },
    })

    await expect(ctx.web.fetch({ url: 'https://example.com' })).rejects.toBe(boom)
  })

  it('aggregates an all-extractor failure into one WebError', async () => {
    const ctx = await mount({
      fakes: {
        a: async () => { throw new Error('a down') },
        b: async () => { throw new Error('b down') },
      },
    })

    await expect(ctx.web.fetch({ url: 'https://example.com' })).rejects.toMatchObject({
      name: 'WebError',
      code: 'WEB_UPSTREAM_ERROR',
    })
    await expect(ctx.web.fetch({ url: 'https://example.com' })).rejects.toThrow(
      /all web fetch backends failed \(a, b\): a: a down; b: b down/,
    )
  })

  it('rejects a backend list that contains its own id', async () => {
    const ctx = new Context()
    await ctx.plugin(WebRuntime)
    await expect(ctx.plugin(fetchMulti, { id: 'multi', backends: ['multi'] }))
      .rejects.toThrow(/must not contain its own id/)
  })
})