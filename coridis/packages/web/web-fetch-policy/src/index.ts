/**
 * Adaptive fetch routing policy. `ctx.web.fetch()` delegates here when the
 * web config selects `fetchProvider: policy`; the policy picks a registered
 * extractor per URL class using decayed quality statistics and re-fetch
 * feedback, then delegates through `ctx.web.fetchWith()`.
 *
 * @module @coridis/web-fetch-policy
 */

import type { Context } from '@deepseek-ai/cordis'
import { WebError } from '@coridis/web'
import type { WebFetchPolicy, WebFetchRequest, WebFetchResult } from '@coridis/web'
import { classifyUrl } from './classifier.ts'
import { createEngine } from './engine.ts'
import type { Choice, FetchPolicyEngine, FetchPolicySnapshot, PreferredRule } from './engine.ts'
import { defaultStorePath, loadPolicyFile, savePolicyFile } from './store.ts'

/** Cordis plugin name used by loader diagnostics. */
export const name = 'web-fetch-policy'

/** The seam this policy routes. */
export const inject = ['web']

/** Extractors routed when the config omits `candidates`. */
export const DEFAULT_CANDIDATES = ['deepseek', 'tavily', 'http'] as const

/** Policy configuration. */
export interface Config {
  /** Candidate extractor ids. Defaults to deepseek/tavily/http. */
  readonly candidates?: readonly string[]
  /** Softmax temperature; `0` always picks the best score. Defaults to 0.15. */
  readonly exploration?: number
  /** Statistics half-life in milliseconds. Defaults to 300000. */
  readonly halfLifeMs?: number
  /** Cooldown after a rate-limited call. Defaults to 30000. */
  readonly cooldownMs?: number
  /** Window in which a hit adds a bonus. Defaults to 5000. */
  readonly burstMs?: number
  /** Window for treating two fetches as the same page. Defaults to 120000. */
  readonly reFetchMs?: number
  /** Extra extractors to try when the chosen one fails. Defaults to 1. */
  readonly fallbacks?: number
  /** Initial score bonus per provider id. */
  readonly weights?: Readonly<Record<string, number>>
  /**
   * Host rules that bypass scoring. Use for anti-bot sites that need a
   * specific extractor, e.g. `[{ host: 'bilibili.com', provider: 'firecrawl' }]`.
   */
  readonly preferred?: readonly PreferredRule[]
  /**
   * Extractor used as a last resort when the normal candidates fail or return
   * an anti-bot shell page (e.g. `firecrawl`). Leave unset to disable.
   */
  readonly escalateTo?: string
  /** Text shorter than this (or a challenge marker) triggers escalation. Defaults to 80. */
  readonly escalateMinChars?: number
  /** Persist statistics. Defaults to true. */
  readonly persist?: boolean
  /** Memory file path; defaults to `${CORIDIS_DATA_DIR}/fetch-policy.json`. */
  readonly storePath?: string
}

/** Register the fetch routing policy and provide `ctx.fetchPolicy`. */
export function apply(ctx: Context, config: Config = {}): void {
  const candidates = config.candidates ?? DEFAULT_CANDIDATES
  const engine: FetchPolicyEngine = createEngine({
    candidates,
    exploration: config.exploration ?? 0.15,
    halfLifeMs: config.halfLifeMs ?? 300_000,
    cooldownMs: config.cooldownMs ?? 30_000,
    burstMs: config.burstMs ?? 5_000,
    reFetchMs: config.reFetchMs ?? 120_000,
    ...(config.weights === undefined ? {} : { weights: config.weights }),
    ...(config.preferred === undefined ? {} : { preferred: config.preferred }),
  }, {
    now: () => Date.now(),
    random: () => Math.random(),
  })

  const fallbacks = Math.max(0, Math.floor(config.fallbacks ?? 1))
  const storePath = config.persist === false
    ? undefined
    : config.storePath ?? defaultStorePath()
  if (storePath !== undefined) {
    const file = loadPolicyFile(storePath)
    if (file !== undefined) engine.hydrate(file.classes)
  }

  let dirty = false
  let timer: ReturnType<typeof setTimeout> | undefined
  const flush = (): void => {
    if (storePath === undefined || !dirty) return
    dirty = false
    if (timer !== undefined) {
      clearTimeout(timer)
      timer = undefined
    }
    try {
      savePolicyFile(storePath, engine.stats())
    } catch {
      // Memory is best-effort; a failed write must not fail a fetch.
    }
  }
  const scheduleFlush = (): void => {
    if (storePath === undefined) return
    dirty = true
    if (timer !== undefined) return
    timer = setTimeout(flush, 5_000)
    timer.unref?.()
  }

  const policy: WebFetchPolicy = {
    async fetch(request) {
      const registered = ctx.web.providers().fetch
      const escalateTo = config.escalateTo !== undefined
        && registered.includes(config.escalateTo)
        ? config.escalateTo
        : undefined
      const minChars = Math.max(0, Math.floor(config.escalateMinChars ?? 80))
      const tried = new Set<string>()
      let lastError: unknown
      let lowQuality: WebFetchResult | undefined

      const call = async (providerId: string, cls: ReturnType<typeof classifyUrl>) => {
        const started = Date.now()
        try {
          const result = await ctx.web.fetchWith(providerId, request)
          const low = isLowQuality(result, minChars)
          engine.record(cls, providerId, {
            kind: 'result',
            result: low
              ? { url: result.url, ...(result.title === undefined ? {} : { title: result.title }), text: '' }
              : result,
            latencyMs: Date.now() - started,
          })
          scheduleFlush()
          return { result, low }
        } catch (error) {
          engine.record(cls, providerId, {
            kind: 'error',
            error,
            latencyMs: Date.now() - started,
          })
          scheduleFlush()
          throw error
        }
      }

      for (let attempt = 0; attempt <= fallbacks; attempt++) {
        const available = registered.filter(id => !tried.has(id))
        if (available.length === 0) break

        let choice
        try {
          choice = engine.choose(request.url, available, {
            skipReFetchPenalty: attempt > 0,
          })
        } catch (error) {
          if (
            lastError !== undefined
            && error instanceof WebError
            && error.code === 'WEB_PROVIDER_UNAVAILABLE'
          ) {
            break
          }
          throw error
        }
        ctx.emit('web/fetch-policy-choice', choice)
        tried.add(choice.providerId)
        try {
          const { result, low } = await call(choice.providerId, choice.cls)
          if (low && escalateTo !== undefined && !tried.has(escalateTo)) {
            lowQuality = result
            break
          }
          return result
        } catch (error) {
          lastError = error
        }
      }

      const shouldEscalate = escalateTo !== undefined
        && !tried.has(escalateTo)
        && (lowQuality !== undefined || canEscalate(lastError, request))
      if (shouldEscalate) {
        const cls = classifyUrl(request.url)
        ctx.emit('web/fetch-policy-choice', { providerId: escalateTo, cls, scores: {} })
        tried.add(escalateTo)
        try {
          return (await call(escalateTo, cls)).result
        } catch (error) {
          if (lowQuality !== undefined) return lowQuality
          // Keep the original failure: the escalation backend is a fallback.
          lastError ??= error
        }
      }

      if (lowQuality !== undefined) return lowQuality
      throw lastError ?? new WebError(
        'WEB_PROVIDER_UNAVAILABLE',
        'no web fetch backend could serve the request',
      )
    },
    snapshot(): FetchPolicySnapshot {
      return engine.snapshot()
    },
  }

  ctx.provide('fetchPolicy', policy)
  ctx.effect(() => () => flush(), 'web-fetch-policy.flush')
}

const CHALLENGE_MARKERS = /captcha|enable javascript|just a moment|access denied|verify you are human|cf-chl|cloudflare|人机验证|安全验证/i

/** A short body or an anti-bot challenge shell counts as a low-quality fetch. */
function isLowQuality(result: WebFetchResult, minChars: number): boolean {
  const text = result.text.trim()
  if (text.length < minChars) return true
  return text.length < 2_000 && CHALLENGE_MARKERS.test(text)
}

/** Escalate on provider failures, but never on caller cancellation or bad requests. */
function canEscalate(error: unknown, request: WebFetchRequest): boolean {
  if (request.signal?.aborted === true) return false
  if (error instanceof WebError) return error.code !== 'WEB_INVALID_REQUEST'
  return error !== undefined
}

declare module '@deepseek-ai/cordis' {
  interface Events {
    /** One fetch-routing decision, for diagnostics. @mode emit */
    'web/fetch-policy-choice'(choice: Choice): void
  }
}