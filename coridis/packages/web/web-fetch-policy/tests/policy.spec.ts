import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { WebRuntime } from '@coridis/web'
import * as policyPlugin from '../src/index.ts'
import { loadPolicyFile } from '../src/store.ts'

let root: string | undefined

afterEach(async () => {
  vi.restoreAllMocks()
  if (root !== undefined) await rm(root, { recursive: true, force: true })
  root = undefined
})

async function mount(options: {
  failOnly?: boolean
  storePath?: string
  candidates?: readonly string[]
  fallbacks?: number
  preferred?: readonly { host: string; provider: string }[]
  aText?: string
  firecrawlFails?: boolean
  escalateTo?: string
  escalateMinChars?: number
} = {}): Promise<{ ctx: Context; fiber: Awaited<ReturnType<Context['plugin']>>; events: unknown[]; calls: string[] }> {
  const ctx = new Context()
  await ctx.plugin(WebRuntime, { fetchProvider: 'policy' })
  ctx.web.registerFetchProvider({
    id: 'a',
    async fetch(request) {
      if (options.failOnly === true) throw new Error('a down')
      return { url: request.url, title: 'A', text: options.aText ?? 'Body A' }
    },
  })
  ctx.web.registerFetchProvider({
    id: 'b',
    async fetch(request) {
      return { url: request.url, text: 'Body B' }
    },
  })
  const calls: string[] = []
  ctx.web.registerFetchProvider({
    id: 'firecrawl',
    async fetch(request) {
      calls.push('firecrawl')
      if (options.firecrawlFails === true) throw new Error('firecrawl down')
      return { url: request.url, text: 'Body FC' }
    },
  })
  const fiber = await ctx.plugin(policyPlugin, {
    candidates: options.candidates ?? ['a', 'b'],
    exploration: 0,
    ...(options.fallbacks === undefined ? {} : { fallbacks: options.fallbacks }),
    ...(options.preferred === undefined ? {} : { preferred: options.preferred }),
    ...(options.escalateTo === undefined ? {} : { escalateTo: options.escalateTo }),
    ...(options.escalateMinChars === undefined ? {} : { escalateMinChars: options.escalateMinChars }),
    persist: options.storePath === undefined ? false : true,
    ...(options.storePath === undefined ? {} : { storePath: options.storePath }),
  })
  const events: unknown[] = []
  ctx.on('web/fetch-policy-choice', choice => { events.push(choice) })
  return { ctx, fiber, events, calls }
}

describe('web-fetch-policy plugin', () => {
  it('routes fetches through the selected extractor and emits a choice', async () => {
    const { ctx, events } = await mount()

    const result = await ctx.web.fetch({ url: 'https://example.com/page' })

    expect(['Body A', 'Body B']).toContain(result.text)
    expect(events).toHaveLength(1)
    expect(events[0]).toMatchObject({ cls: 'general' })
  })

  it('records failures and exposes them in the snapshot', async () => {
    const { ctx } = await mount({ failOnly: true, candidates: ['a'] })

    await expect(ctx.web.fetch({ url: 'https://example.com/page' })).rejects.toThrow('a down')

    const snapshot = ctx.fetchPolicy?.snapshot() as {
      general?: Record<string, { samples: number; cooling: boolean }>
    }
    expect(snapshot.general?.a?.samples).toBeGreaterThan(0)
  })

  it('falls back to the next extractor when the chosen one fails', async () => {
    vi.spyOn(Math, 'random').mockReturnValue(0.1)
    const { ctx, events } = await mount({ failOnly: true, candidates: ['a', 'b'], fallbacks: 1 })

    const result = await ctx.web.fetch({ url: 'https://example.com/page' })

    expect(result.text).toBe('Body B')
    expect(events).toHaveLength(2)
    expect(ctx.fetchPolicy?.snapshot()).toMatchObject({
      general: { a: { samples: expect.any(Number) } },
    })
  })

  it('does not fall back when fallbacks is zero', async () => {
    vi.spyOn(Math, 'random').mockReturnValue(0.1)
    const { ctx, events } = await mount({ failOnly: true, candidates: ['a', 'b'], fallbacks: 0 })

    await expect(ctx.web.fetch({ url: 'https://example.com/page' })).rejects.toThrow('a down')
    expect(events).toHaveLength(1)
  })

  it('routes anti-bot hosts to the preferred provider without manual switching', async () => {
    const { ctx, calls } = await mount({
      candidates: ['a'],
      preferred: [{ host: 'bilibili.com', provider: 'firecrawl' }],
    })

    expect((await ctx.web.fetch({ url: 'https://www.bilibili.com/video/BV1' })).text)
      .toBe('Body FC')
    expect(calls).toEqual(['firecrawl'])

    expect((await ctx.web.fetch({ url: 'https://example.com/page' })).text)
      .toBe('Body A')
    expect(calls).toEqual(['firecrawl'])
  })

  it('escalates to the last-resort extractor when candidates fail', async () => {
    const { ctx } = await mount({
      failOnly: true,
      candidates: ['a'],
      fallbacks: 0,
      escalateTo: 'firecrawl',
    })
    expect((await ctx.web.fetch({ url: 'https://example.com/x' })).text).toBe('Body FC')
  })

  it('escalates when the normal extractor returns an anti-bot shell', async () => {
    const { ctx } = await mount({
      candidates: ['a'],
      aText: '<html>enable JavaScript and captcha</html>',
      escalateTo: 'firecrawl',
    })
    expect((await ctx.web.fetch({ url: 'https://example.com/x' })).text).toBe('Body FC')
  })

  it('does not escalate healthy pages', async () => {
    const { ctx, calls } = await mount({
      candidates: ['a'],
      aText: 'x'.repeat(200),
      escalateTo: 'firecrawl',
    })
    expect((await ctx.web.fetch({ url: 'https://example.com/x' })).text).toHaveLength(200)
    expect(calls).toEqual([])
  })

  it('keeps the original error when escalation also fails', async () => {
    const { ctx } = await mount({
      failOnly: true,
      candidates: ['a'],
      fallbacks: 0,
      escalateTo: 'firecrawl',
      firecrawlFails: true,
    })
    await expect(ctx.web.fetch({ url: 'https://example.com/x' })).rejects.toThrow('a down')
  })

  it('writes the fetch memory file when the policy fiber is disposed', async () => {
    root = await mkdtemp(join(tmpdir(), 'coridis-fetch-policy-plugin-'))
    const storePath = join(root, '.dsh', 'fetch-policy.json')
    const { ctx, fiber } = await mount({ storePath, candidates: ['a'] })

    await ctx.web.fetch({ url: 'https://arxiv.org/abs/1' })
    await fiber.dispose()

    const file = loadPolicyFile(storePath)
    expect(file?.classes.academic?.a?.samples).toBeGreaterThan(0)
  })
})