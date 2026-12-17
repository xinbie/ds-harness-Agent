import { describe, expect, it } from 'vitest'
import { WebError } from '@coridis/web'
import type { WebFetchResult } from '@coridis/web'
import { createEngine } from '../src/engine.ts'
import type { EngineConfig } from '../src/engine.ts'

interface Harness {
  readonly engine: ReturnType<typeof createEngine>
  advance(ms: number): void
  setRandom(value: number): void
}

function harness(overrides: Partial<EngineConfig> = {}): Harness {
  // Non-zero origin so timestamps are never confused with the "never" sentinel.
  let clock = 1_000
  let random = 0.9
  const engine = createEngine({
    candidates: ['a', 'b'],
    exploration: 0,
    halfLifeMs: 300_000,
    cooldownMs: 30_000,
    burstMs: 5_000,
    reFetchMs: 120_000,
    ...overrides,
  }, {
    now: () => clock,
    random: () => random,
  })
  return {
    engine,
    advance: (ms: number) => { clock += ms },
    setRandom: (value: number) => { random = value },
  }
}

const page: WebFetchResult = {
  url: 'https://example.com/page',
  title: 'Page',
  text: 'Useful body text.',
}

function recordHit(engine: Harness['engine'], providerId: string, times: number, url = 'https://example.com/page'): void {
  for (let index = 0; index < times; index++) {
    engine.record(classOf(url), providerId, { kind: 'result', result: page, latencyMs: 100 })
  }
}

function recordEmpty(engine: Harness['engine'], providerId: string, times: number, url = 'https://example.com/page'): void {
  for (let index = 0; index < times; index++) {
    engine.record(classOf(url), providerId, {
      kind: 'result',
      result: { url, text: '   ' },
      latencyMs: 100,
    })
  }
}

function recordError(engine: Harness['engine'], providerId: string, error: unknown, times = 1, url = 'https://example.com/page'): void {
  for (let index = 0; index < times; index++) {
    engine.record(classOf(url), providerId, { kind: 'error', error, latencyMs: 100 })
  }
}

function classOf(url: string): 'general' | 'academic' {
  return url.includes('arxiv') ? 'academic' : 'general'
}

describe('fetch routing engine', () => {
  it('starts cold with a uniform choice', () => {
    expect(harness().engine.choose('https://example.com/page', ['a', 'b'])).toMatchObject({
      providerId: 'b',
      cls: 'general',
    })
  })

  it('prefers the extractor with usable body text once warm', () => {
    const h = harness()
    recordEmpty(h.engine, 'a', 3)
    recordHit(h.engine, 'b', 3)
    expect(h.engine.choose('https://example.com/page', ['a', 'b']).providerId).toBe('b')
  })

  it('cools a rate-limited extractor down and releases it afterwards', () => {
    const h = harness()
    recordHit(h.engine, 'a', 50)
    recordError(h.engine, 'a', new WebError('WEB_RATE_LIMITED', 'slow down'), 1)
    recordHit(h.engine, 'b', 6)
    recordEmpty(h.engine, 'b', 2)

    expect(h.engine.choose('https://example.com/page', ['a', 'b']).providerId).toBe('b')

    h.advance(30_001)
    expect(h.engine.choose('https://example.com/other', ['a', 'b']).providerId).toBe('a')
  })

  it('keeps statistics isolated per URL class', () => {
    const h = harness()
    recordHit(h.engine, 'a', 5, 'https://arxiv.org/abs/1')
    const choice = h.engine.choose('https://example.com/page', ['a', 'b'])
    expect(choice.cls).toBe('general')
    expect(choice.providerId).toBe('b')
    expect(h.engine.stats().academic?.a?.hit).toBe(5)
  })

  it('penalizes the previous extractor when the same URL is re-fetched', () => {
    const h = harness()
    const first = h.engine.choose('https://example.com/page', ['a', 'b'])
    recordHit(h.engine, first.providerId, 1)
    h.advance(1_000)
    h.engine.choose('https://example.com/page', ['a', 'b'])

    expect(h.engine.stats().general?.[first.providerId]?.reFetch).toBe(1)
  })

  it('decays old evidence over time', () => {
    const h = harness()
    recordHit(h.engine, 'a', 5)
    const before = h.engine.snapshot().general?.a?.score ?? 0
    h.advance(300_000 * 10)
    const after = h.engine.snapshot().general?.a?.score ?? 0
    expect(before).toBeGreaterThan(after)
  })

  it('uses softmax exploration when configured', () => {
    const h = harness({ exploration: 1 })
    recordHit(h.engine, 'a', 5)
    recordEmpty(h.engine, 'b', 3)
    h.setRandom(0.99)
    expect(h.engine.choose('https://example.com/page', ['a', 'b']).providerId).toBe('b')
  })

  it('routes preferred hosts and their subdomains to the chosen provider', () => {
    const h = harness({ preferred: [{ host: 'bilibili.com', provider: 'firecrawl' }] })
    expect(h.engine.choose('https://www.bilibili.com/video/BV1', ['a', 'b', 'firecrawl']).providerId)
      .toBe('firecrawl')
    expect(h.engine.choose('https://bilibili.com/x', ['a', 'b', 'firecrawl']).providerId)
      .toBe('firecrawl')
    expect(h.engine.choose('https://m.douyin.com/share/video/1', ['a', 'b', 'firecrawl']).providerId)
      .toBe('b')
  })

  it('does not match lookalike domains or unregistered providers', () => {
    const h = harness({ preferred: [{ host: 'bilibili.com', provider: 'firecrawl' }] })
    expect(h.engine.choose('https://evilbilibili.com/x', ['a', 'b', 'firecrawl']).providerId)
      .toBe('b')
    expect(h.engine.choose('https://www.bilibili.com/x', ['a', 'b']).providerId)
      .toBe('b')
  })

  it('falls back to normal routing while the preferred provider is cooling', () => {
    const h = harness({ preferred: [{ host: 'bilibili.com', provider: 'firecrawl' }] })
    h.engine.record('general', 'firecrawl', {
      kind: 'error',
      error: new WebError('WEB_RATE_LIMITED', 'slow down'),
      latencyMs: 10,
    })
    expect(h.engine.choose('https://www.bilibili.com/video/BV2', ['a', 'b', 'firecrawl']).providerId)
      .toBe('b')
  })

  it('rejects a choice when no configured extractor is registered', () => {
    expect(() => harness().engine.choose('https://example.com', ['x']))
      .toThrow(/no configured fetch backend/)
  })
})