import { describe, expect, it } from 'vitest'
import { WebError } from '@coridis/web'
import type { WebSearchResult } from '@coridis/web'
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
    reSearchMs: 120_000,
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

const hit: WebSearchResult = {
  sources: [{ title: 'Hit', url: 'https://example.com/hit', snippet: 'ok' }],
}

function recordHit(engine: Harness['engine'], providerId: string, times: number, query = 'q'): void {
  for (let index = 0; index < times; index++) {
    engine.record(classOf(query), providerId, { kind: 'result', result: hit, latencyMs: 100 })
  }
}

function recordEmpty(engine: Harness['engine'], providerId: string, times: number, query = 'q'): void {
  for (let index = 0; index < times; index++) {
    engine.record(classOf(query), providerId, { kind: 'result', result: { sources: [] }, latencyMs: 100 })
  }
}

function recordError(engine: Harness['engine'], providerId: string, error: unknown, times = 1, query = 'q'): void {
  for (let index = 0; index < times; index++) {
    engine.record(classOf(query), providerId, { kind: 'error', error, latencyMs: 100 })
  }
}

function classOf(query: string): 'general' | 'academic' | 'news' | 'tech' {
  // Mirrors classifyQuery for the queries used in this file.
  if (/arxiv|paper/.test(query)) return 'academic'
  return 'general'
}

describe('routing engine', () => {
  it('starts cold with a uniform choice among candidates', () => {
    const h = harness()
    expect(h.engine.choose('hello', ['a', 'b'])).toMatchObject({
      providerId: 'b',
      cls: 'general',
    })
  })

  it('prefers the provider with quality hits once warm', () => {
    const h = harness()
    recordHit(h.engine, 'a', 3)
    recordError(h.engine, 'b', new Error('boom'), 3)
    expect(h.engine.choose('plain query', ['a', 'b']).providerId).toBe('a')
  })

  it('treats empty result sets as a partial penalty', () => {
    const h = harness()
    recordEmpty(h.engine, 'a', 3)
    recordHit(h.engine, 'b', 3)
    expect(h.engine.choose('plain query', ['a', 'b']).providerId).toBe('b')
  })

  it('cools a rate-limited provider down and releases it afterwards', () => {
    const h = harness()
    recordHit(h.engine, 'a', 50)
    recordError(h.engine, 'a', new WebError('WEB_RATE_LIMITED', 'slow down'), 1)
    recordHit(h.engine, 'b', 6)
    recordEmpty(h.engine, 'b', 2)

    expect(h.engine.choose('plain query', ['a', 'b']).providerId).toBe('b')

    h.advance(30_001)
    expect(h.engine.choose('plain query two', ['a', 'b']).providerId).toBe('a')
  })

  it('keeps statistics isolated per query class', () => {
    const h = harness()
    recordHit(h.engine, 'a', 5, 'arxiv transformer paper')
    // The news bucket has no samples yet, so it must still be cold/uniform.
    const choice = h.engine.choose('today breaking news', ['a', 'b'])
    expect(choice.cls).toBe('news')
    expect(choice.providerId).toBe('b')
    expect(h.engine.stats().academic?.a?.hit).toBe(5)
  })

  it('penalizes the previous provider when the same query is re-issued', () => {
    const h = harness()
    const first = h.engine.choose('cordis docs', ['a', 'b'])
    recordHit(h.engine, first.providerId, 1, 'cordis docs')
    h.advance(1_000)
    h.engine.choose('cordis docs', ['a', 'b'])

    const reSearch = h.engine.stats().general?.[first.providerId]?.reSearch ?? 0
    expect(reSearch).toBe(1)
  })

  it('decays old evidence over time', () => {
    const h = harness()
    recordHit(h.engine, 'a', 5, 'plain query')
    const before = h.engine.snapshot().general?.a?.score ?? 0
    h.advance(300_000 * 10)
    const after = h.engine.snapshot().general?.a?.score ?? 0
    expect(before).toBeGreaterThan(after)
  })

  it('uses softmax exploration when configured', () => {
    const h = harness({ exploration: 1 })
    recordHit(h.engine, 'a', 5)
    recordEmpty(h.engine, 'b', 3)
    // The random draw lands in the low-probability provider's slice.
    h.setRandom(0.99)
    expect(h.engine.choose('plain query', ['a', 'b']).providerId).toBe('b')
  })

  it('rejects a choice when no configured backend is registered', () => {
    const h = harness()
    expect(() => h.engine.choose('query', ['x'])).toThrow(/no configured search backend/)
  })
})