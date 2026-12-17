/**
 * Pure fetch-routing engine: decayed per-(URL class, extractor) statistics,
 * quality scoring, cooldown, re-fetch feedback, and softmax selection.
 *
 * @module @coridis/web-fetch-policy/engine
 */

import { WebError } from '@coridis/web'
import type { WebFetchResult } from '@coridis/web'
import { classifyUrl } from './classifier.ts'
import type { UrlClass } from './classifier.ts'

/** Decayed evidence for one (URL class, extractor) pair. */
export interface ProviderStats {
  samples: number
  hit: number
  empty: number
  errors: number
  rateLimited: number
  reFetch: number
  latencyEmaMs: number
  lastSampleAt: number
  lastHitAt: number
  lastRateLimitAt: number
}

/** Diagnostic view of one extractor inside one URL class. */
export interface ProviderScore {
  readonly score: number
  readonly samples: number
  readonly cooling: boolean
}

/** Diagnostic snapshot keyed by URL class then provider id. */
export type FetchPolicySnapshot = Record<string, Record<string, ProviderScore>>

/** One recorded fetch outcome. */
export type RecordOutcome =
  | { readonly kind: 'result'; readonly result: WebFetchResult; readonly latencyMs: number }
  | { readonly kind: 'error'; readonly error: unknown; readonly latencyMs: number }

/** One site rule: requests to this host (or its subdomains) use `provider`. */
export interface PreferredRule {
  readonly host: string
  readonly provider: string
}

/** Engine configuration with defaults resolved. */
export interface EngineConfig {
  readonly candidates: readonly string[]
  readonly exploration: number
  readonly halfLifeMs: number
  readonly cooldownMs: number
  readonly burstMs: number
  readonly reFetchMs: number
  readonly weights?: Readonly<Record<string, number>>
  /** Host rules that bypass scoring, e.g. anti-bot sites → firecrawl. */
  readonly preferred?: readonly PreferredRule[]
}

/** Injectable clock and randomness. */
export interface EngineDeps {
  readonly now: () => number
  readonly random: () => number
}

/** One routing decision. */
export interface Choice {
  readonly providerId: string
  readonly cls: UrlClass
  readonly scores: Readonly<Record<string, number>>
}

/** Options for one routing decision. */
export interface ChooseOptions {
  /** Skip the re-fetch penalty (used when retrying after a failed attempt). */
  readonly skipReFetchPenalty?: boolean
}

/** The pure engine surface used by the plugin and the tests. */
export interface FetchPolicyEngine {
  choose(url: string, available: readonly string[], options?: ChooseOptions): Choice
  record(cls: UrlClass, providerId: string, outcome: RecordOutcome): void
  snapshot(): FetchPolicySnapshot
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
    reFetch: 0,
    latencyEmaMs: DEFAULT_LATENCY_MS,
    lastSampleAt: 0,
    lastHitAt: 0,
    lastRateLimitAt: 0,
  }
}

/** Build the pure engine. */
export function createEngine(config: EngineConfig, deps: EngineDeps): FetchPolicyEngine {
  const classes = new Map<string, Map<string, ProviderStats>>()
  const recent = new Map<string, { cls: UrlClass; providerId: string; ts: number }>()

  const statsOf = (cls: UrlClass, providerId: string): ProviderStats =>
    classes.get(cls)?.get(providerId) ?? emptyStats()

  const store = (cls: UrlClass, providerId: string, stats: ProviderStats): void => {
    let bucket = classes.get(cls)
    if (bucket === undefined) {
      bucket = new Map()
      classes.set(cls, bucket)
    }
    bucket.set(providerId, stats)
  }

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
      reFetch: stats.reFetch * factor,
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
    score -= (1 * s.reFetch) / denominator
    score -= 0.5 * Math.min(1, s.latencyEmaMs / 5_000)
    if (s.lastHitAt > 0 && now - s.lastHitAt <= config.burstMs) score += 0.75
    return score
  }

  const pickUniform = (pool: readonly string[]): string => {
    const index = Math.min(pool.length - 1, Math.floor(deps.random() * pool.length))
    return pool[Math.max(0, index)]!
  }

  const recordReFetch = (cls: UrlClass, providerId: string): void => {
    const now = deps.now()
    const stats = decayed(statsOf(cls, providerId), now)
    stats.samples += 1
    stats.reFetch += 1
    stats.lastSampleAt = now
    store(cls, providerId, stats)
  }

  return {
    choose(url, available, options = {}) {
      const now = deps.now()
      const cls = classifyUrl(url)

      const fingerprint = urlFingerprint(url)
      const previous = recent.get(fingerprint)
      if (
        options.skipReFetchPenalty !== true
        && previous !== undefined
        && now - previous.ts <= config.reFetchMs
      ) {
        recordReFetch(previous.cls, previous.providerId)
      }

      const candidates = config.candidates.filter(id => available.includes(id))
      const ruleProvider = preferredFor(config.preferred, url, available)
      if (ruleProvider !== undefined && !isCooling(statsOf(cls, ruleProvider), now)) {
        const scores: Record<string, number> = {
          [ruleProvider]: scoreOf(statsOf(cls, ruleProvider), now, ruleProvider),
        }
        recent.set(fingerprint, { cls, providerId: ruleProvider, ts: now })
        pruneRecent(recent, now, config.reFetchMs)
        return { providerId: ruleProvider, cls, scores }
      }

      if (candidates.length === 0) {
        throw new WebError(
          'WEB_PROVIDER_UNAVAILABLE',
          `no configured fetch backend is registered (${config.candidates.join(', ')})`,
        )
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
      pruneRecent(recent, now, config.reFetchMs)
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
        if (outcome.result.text.trim() !== '') {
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
      const result: FetchPolicySnapshot = {}
      for (const [cls, bucket] of classes) {
        const perProvider: Record<string, ProviderScore> = {}
        for (const [providerId, stats] of bucket) {
          perProvider[providerId] = {
            score: scoreOf(stats, now, providerId),
            samples: decayed(stats, now).samples,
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
          store(cls as UrlClass, providerId, { ...emptyStats(), ...value })
        }
      }
    },
  }
}

/** First matching host rule whose provider is currently registered. */
function preferredFor(
  rules: readonly PreferredRule[] | undefined,
  url: string,
  available: readonly string[],
): string | undefined {
  if (rules === undefined || rules.length === 0) return undefined
  let host: string
  try {
    host = new URL(url).hostname.toLowerCase()
  } catch {
    return undefined
  }
  for (const rule of rules) {
    const target = rule.host.toLowerCase().replace(/^\./, '')
    if (target === '') continue
    if (host !== target && !host.endsWith(`.${target}`)) continue
    if (available.includes(rule.provider)) return rule.provider
  }
  return undefined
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

/** Canonical identity for re-fetch detection. */
export function urlFingerprint(raw: string): string {
  try {
    const url = new URL(raw)
    url.hash = ''
    url.hostname = url.hostname.toLowerCase()
    return url.href
  } catch {
    return raw.trim()
  }
}

function pruneRecent(
  recent: Map<string, { cls: UrlClass; providerId: string; ts: number }>,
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