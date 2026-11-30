/**
 * Adaptive search routing policy. `ctx.web.search()` delegates here when the
 * web config selects `searchProvider: policy`; the policy picks a registered
 * backend per query class using decayed quality statistics and re-search
 * feedback, then delegates through `ctx.web.searchWith()`.
 *
 * @module @coridis/web-search-policy
 */

import type { Context } from '@deepseek-ai/cordis'
import type { WebSearchPolicy } from '@coridis/web'
import { createEngine } from './engine.ts'
import type { Choice, PolicyEngine, PolicySnapshot } from './engine.ts'
import { defaultStorePath, loadPolicyFile, savePolicyFile } from './store.ts'

/** Cordis plugin name used by loader diagnostics. */
export const name = 'web-search-policy'

/** The seam this policy routes. */
export const inject = ['web']

/** Backends routed when the config omits `candidates`. */
export const DEFAULT_CANDIDATES = ['deepseek', 'tavily', 'serper'] as const

/** Policy configuration. */
export interface Config {
  /** Candidate backend ids. Defaults to deepseek/tavily/serper. */
  readonly candidates?: readonly string[]
  /** Softmax temperature; `0` always picks the best score. Defaults to 0.15. */
  readonly exploration?: number
  /** Statistics half-life in milliseconds. Defaults to 300000. */
  readonly halfLifeMs?: number
  /** Cooldown after a rate-limited call. Defaults to 30000. */
  readonly cooldownMs?: number
  /** Window in which a hit adds a bonus. Defaults to 5000. */
  readonly burstMs?: number
  /** Window for treating two queries as the same search. Defaults to 120000. */
  readonly reSearchMs?: number
  /** Initial score bonus per provider id. */
  readonly weights?: Readonly<Record<string, number>>
  /** Persist statistics. Defaults to true. */
  readonly persist?: boolean
  /** Memory file path; defaults to `${CORIDIS_DATA_DIR}/search-policy.json`. */
  readonly storePath?: string
}

/** Register the routing policy and provide `ctx.searchPolicy`. */
export function apply(ctx: Context, config: Config = {}): void {
  const candidates = config.candidates ?? DEFAULT_CANDIDATES
  const engine: PolicyEngine = createEngine({
    candidates,
    exploration: config.exploration ?? 0.15,
    halfLifeMs: config.halfLifeMs ?? 300_000,
    cooldownMs: config.cooldownMs ?? 30_000,
    burstMs: config.burstMs ?? 5_000,
    reSearchMs: config.reSearchMs ?? 120_000,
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
      // Memory is best-effort; a failed write must not fail a search.
    }
  }
  const scheduleFlush = (): void => {
    if (storePath === undefined) return
    dirty = true
    if (timer !== undefined) return
    timer = setTimeout(flush, 5_000)
    timer.unref?.()
  }

  const policy: WebSearchPolicy = {
    async search(request) {
      const registered = ctx.web.providers().search
      const choice = engine.choose(request.query, registered)
      ctx.emit('web/policy-choice', choice)
      const started = Date.now()
      try {
        const result = await ctx.web.searchWith(choice.providerId, request)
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
    snapshot(): PolicySnapshot {
      return engine.snapshot()
    },
  }

  ctx.provide('searchPolicy', policy)
  ctx.effect(() => () => flush(), 'web-search-policy.flush')
}

declare module '@deepseek-ai/cordis' {
  interface Events {
    /** One search-routing decision, for diagnostics. @mode emit */
    'web/policy-choice'(choice: Choice): void
  }
}