/**
 * Pure routing engine: decayed per-(class, provider) statistics, quality
 * scoring, cooldown, re-search feedback, and softmax selection. Network I/O
 * and persistence live elsewhere so this module is deterministic in tests.
 *
 * @module @coridis/web-search-policy/engine
 */

import { WebError } from '@coridis/web'
import type { WebSearchResult } from '@coridis/web'
import { classifyQuery } from './classifier.ts'
import type { QueryClass } from './classifier.ts'

/** Decayed evidence for one (class, provider) pair. */
export interface ProviderStats {
  samples: number
  hit: number
  empty: number
  errors: number
  rateLimited: number
  reSearch: number
  sourceSum: number
  latencyEmaMs: number
  lastSampleAt: number
  lastHitAt: number
  lastRateLimitAt: number
}

/** Diagnostic view of one provider inside one class. */
export interface ProviderScore {
  readonly score: number
  readonly samples: number
  readonly cooling: boolean
}

/** Diagnostic snapshot keyed by class then provider id. */
export type PolicySnapshot = Record<string, Record<string, ProviderScore>>

/** One recorded call outcome. */
export type RecordOutcome =
  | { readonly kind: 'result'; readonly result: WebSearchResult; readonly latencyMs: number }
  | { readonly kind: 'error'; readonly error: unknown; readonly latencyMs: number }

/** Engine configuration with all defaults resolved. */
export interface EngineConfig {
  readonly candidates: readonly string[]
  readonly exploration: number
  readonly halfLifeMs: number
  readonly cooldownMs: number
  readonly burstMs: number
  readonly reSearchMs: number
  readonly weights?: Readonly<Record<string, number>>
}

/** Injectable clock and randomness. */
export interface EngineDeps {
  readonly now: () => number
  readonly random: () => number
}

/** One routing decision. */
export interface Choice {
  readonly providerId: string
  readonly cls: QueryClass
  readonly scores: Readonly<Record<string, number>>
}

/** The pure engine surface used by the plugin and the tests. */
export interface PolicyEngine {
  choose(query: string, available: readonly string[]): Choice
  record(cls: QueryClass, providerId: string, outcome: RecordOutcome): void
  snapshot(): PolicySnapshot
  stats(): Record<string, Record<string, ProviderStats>>
  hydrate(stats: Record<string, Record<string, ProviderStats>>): void
}

const COLD_SAMPLES = 3
const MIN_EVIDENCE = 5
const DEFAULT_LATENCY_MS = 1_000

/** A zeroed statistics record. */
export function emptyStats(): ProviderStats {
  return {
    samples: 0,
    hit: 0,
    empty: 0,
    errors: 0,
    rateLimited: 0,
    reSearch: 0,
    sourceSum: 0,
    latencyEmaMs: DEFAULT_LATENCY_MS,
    lastSampleAt: 0,
    lastHitAt: 0,
    lastRateLimitAt: 0,
  }
}

/** Build the pure engine. */
export function createEngine(config: EngineConfig, deps: EngineDeps): PolicyEngine {
  const classes = new Map<string, Map<string, ProviderStats>>()
  const recent = new Map<string, { cls: QueryClass; providerId: string; ts: number }>()

  const statsOf = (cls: QueryClass, providerId: string): ProviderStats =>
    classes.get(cls)?.get(providerId) ?? emptyStats()

  const store = (cls: QueryClass, providerId: string, stats: ProviderStats): void => {
    let bucket = classes.get(cls)
    if (bucket === undefined) {
      bucket = new Map()
      classes.set(cls, bucket)
    }
    bucket.set(providerId, stats)
  }

  /** Exponential decay by elapsed time; returns a fresh record. */
  const decayed = (stats: ProviderStats, now: number): ProviderStats => {
    if (stats.samples <= 0 || stats.lastSampleAt <= 0) return { ...stats }
    const elapsed = Math.max(0, now - stats.lastSampleAt)
    const factor = 0.5 ** (elapsed / config.halfLifeMs)
    return {
      ...stats,
      samples: stats.samples * factor,
      hit: stats.hit * factor,
      empty: stats.empty * factor,
      errors: stats.errors * factor,
      rateLimited: stats.rateLimited * factor,
      reSearch: stats.reSearch * factor,
      sourceSum: stats.sourceSum * factor,
      lastSampleAt: now,
    }
  }

  const isCooling = (stats: ProviderStats, now: number): boolean =>
    stats.lastRateLimitAt > 0 && now - stats.lastRateLimitAt < config.cooldownMs

  const scoreOf = (stats: ProviderStats, now: number, providerId: string): number => {
    const base = config.weights?.[providerId] ?? 0
    const s = decayed(stats, now)
    if (s.samples <= 0) return base
    const denominator = Math.max(s.samples, MIN_EVIDENCE)
    let score = base
    score += (2 * s.hit) / denominator
    score -= (1.5 * s.empty) / denominator
    score -= (2 * s.errors) / denominator
    score -= (4 * s.rateLimited) / denominator
    score -= (1 * s.reSearch) / denominator
    score -= 0.5 * Math.min(1, s.latencyEmaMs / 5_000)
    if (s.lastHitAt > 0 && now - s.lastHitAt <= config.burstMs) score += 0.75
    return score
  }

  const pickUniform = (pool: readonly string[]): string => {
    const index = Math.min(pool.length - 1, Math.floor(deps.random() * pool.length))
    return pool[Math.max(0, index)]!
  }

  const recordReSearch = (cls: QueryClass, providerId: string): void => {
    const now = deps.now()
    const stats = decayed(statsOf(cls, providerId), now)
    stats.samples += 1
    stats.reSearch += 1
    stats.lastSampleAt = now
    store(cls, providerId, stats)
  }

  return {
    choose(query, available) {
      const now = deps.now()
      const cls = classifyQuery(query)
      const candidates = config.candidates.filter(id => available.includes(id))
      if (candidates.length === 0) {
        throw new WebError(
          'WEB_PROVIDER_UNAVAILABLE',
          `no configured search backend is registered (${config.candidates.join(', ')})`,
        )
      }

      const fingerprint = queryFingerprint(query)
      const previous = recent.get(fingerprint)
      if (previous !== undefined && now - previous.ts <= config.reSearchMs) {
        recordReSearch(previous.cls, previous.providerId)
      }

      const notCooling = candidates.filter(id => !isCooling(statsOf(cls, id), now))
      const pool = notCooling.length > 0 ? notCooling : candidates

      const scores: Record<string, number> = {}
      for (const id of pool) scores[id] = scoreOf(statsOf(cls, id), now, id)

      const cold = pool.some(id => decayed(statsOf(cls, id), now).samples < COLD_SAMPLES)
      let providerId: string
      if (cold) {
        providerId = pickUniform(pool)
      } else if (config.exploration <= 0) {
        providerId = argmax(pool, scores)
      } else {
        providerId = weightedPick(pool, scores, config.exploration, deps.random())
      }

      recent.set(fingerprint, { cls, providerId, ts: now })
      pruneRecent(recent, now, config.reSearchMs)
      return { providerId, cls, scores }
    },

    record(cls, providerId, outcome) {
      const now = deps.now()
      const stats = decayed(statsOf(cls, providerId), now)
      stats.samples += 1
      stats.lastSampleAt = now
      stats.latencyEmaMs = stats.samples <= 1
        ? outcome.latencyMs
        : stats.latencyEmaMs * 0.7 + outcome.latencyMs * 0.3
      if (outcome.kind === 'result') {
        const sources = outcome.result.sources.length
        stats.sourceSum += sources
        if (sources > 0) {
          stats.hit += 1
          stats.lastHitAt = now
        } else {
          stats.empty += 1
        }
      } else {
        stats.errors += 1
        if (isRateLimited(outcome.error)) {
          stats.rateLimited += 1
          stats.lastRateLimitAt = now
        }
      }
      store(cls, providerId, stats)
    },

    snapshot() {
      const now = deps.now()
      const result: PolicySnapshot = {}
      for (const [cls, bucket] of classes) {
        const perProvider: Record<string, ProviderScore> = {}
        for (const [providerId, stats] of bucket) {
          const decayedStats = decayed(stats, now)
          perProvider[providerId] = {
            score: scoreOf(stats, now, providerId),
            samples: decayedStats.samples,
            cooling: isCooling(stats, now),
          }
        }
        result[cls] = perProvider
      }
      return result
    },

    stats() {
      const result: Record<string, Record<string, ProviderStats>> = {}
      for (const [cls, bucket] of classes) {
        const perProvider: Record<string, ProviderStats> = {}
        for (const [providerId, stats] of bucket) perProvider[providerId] = { ...stats }
        result[cls] = perProvider
      }
      return result
    },

    hydrate(stats) {
      for (const [cls, bucket] of Object.entries(stats)) {
        for (const [providerId, value] of Object.entries(bucket)) {
          store(cls as QueryClass, providerId, { ...emptyStats(), ...value })
        }
      }
    },
  }
}

function argmax(pool: readonly string[], scores: Readonly<Record<string, number>>): string {
  let best = pool[0]!
  for (const id of pool) {
    if ((scores[id] ?? 0) > (scores[best] ?? 0)) best = id
  }
  return best
}

function weightedPick(
  pool: readonly string[],
  scores: Readonly<Record<string, number>>,
  temperature: number,
  random: number,
): string {
  const max = Math.max(...pool.map(id => scores[id] ?? 0))
  const weights = pool.map(id => Math.exp(((scores[id] ?? 0) - max) / temperature))
  const total = weights.reduce((sum, weight) => sum + weight, 0)
  let target = random * total
  for (const [index, id] of pool.entries()) {
    target -= weights[index]!
    if (target <= 0) return id
  }
  return pool[pool.length - 1]!
}

function isRateLimited(error: unknown): boolean {
  return error instanceof WebError && error.code === 'WEB_RATE_LIMITED'
}

/** Normalize a query for re-search detection. */
export function queryFingerprint(query: string): string {
  const stopwords = new Set([
    'the', 'a', 'an', 'of', 'and', 'to', 'in', 'is', 'what', 'how', 'for',
    '的', '了', '和', '是', '在', '与',
  ])
  const tokens = query.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []
  const kept = tokens.filter(token => !stopwords.has(token)).sort().slice(0, 8)
  return kept.join(' ') || query.trim().toLowerCase()
}

function pruneRecent(
  recent: Map<string, { cls: QueryClass; providerId: string; ts: number }>,
  now: number,
  windowMs: number,
): void {
  for (const [key, entry] of recent) {
    if (now - entry.ts > windowMs) recent.delete(key)
  }
  while (recent.size > 64) {
    const oldest = recent.keys().next().value
    if (oldest === undefined) break
    recent.delete(oldest)
  }
}