/**
 * Adaptive fetch routing policy. `ctx.web.fetch()` delegates here when the
 * web config selects `fetchProvider: policy`; the policy picks a registered
 * extractor per URL class using decayed quality statistics and re-fetch
 * feedback, then delegates through `ctx.web.fetchWith()`.
 *
 * @module @coridis/web-fetch-policy
 */

import type { Context } from '@deepseek-ai/cordis'
import type { WebFetchPolicy } from '@coridis/web'
import { createEngine } from './engine.ts'
import type { Choice, FetchPolicyEngine, FetchPolicySnapshot } from './engine.ts'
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
  /** Initial score bonus per provider id. */
  readonly weights?: Readonly<Record<string, number>>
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
  }, {
    now: () => Date.now(),
    random: () => Math.random(),
  })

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
      const choice = engine.choose(request.url, registered)
      ctx.emit('web/fetch-policy-choice', choice)
      const started = Date.now()
      try {
        const result = await ctx.web.fetchWith(choice.providerId, request)
        engine.record(choice.cls, choice.providerId, {
          kind: 'result',
          result,
          latencyMs: Date.now() - started,
        })
        scheduleFlush()
        return result
      } catch (error) {
        engine.record(choice.cls, choice.providerId, {
          kind: 'error',
          error,
          latencyMs: Date.now() - started,
        })
        scheduleFlush()
        throw error
      }
    },
    snapshot(): FetchPolicySnapshot {
      return engine.snapshot()
    },
  }

  ctx.provide('fetchPolicy', policy)
  ctx.effect(() => () => flush(), 'web-fetch-policy.flush')
}

declare module '@deepseek-ai/cordis' {
  interface Events {
    /** One fetch-routing decision, for diagnostics. @mode emit */
    'web/fetch-policy-choice'(choice: Choice): void
  }
}