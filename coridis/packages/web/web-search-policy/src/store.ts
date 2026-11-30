/**
 * Persistence for the routing policy: one small JSON file of per-class,
 * per-provider aggregates. Numbers only — no queries, results, paths, or keys.
 *
 * @module @coridis/web-search-policy/store
 */

import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import type { ProviderStats } from './engine.ts'

/** Schema version written into the file. */
export const STORE_VERSION = 1

/** On-disk shape. */
export interface PolicyFile {
  readonly version: number
  readonly updatedAt: number
  readonly classes: Record<string, Record<string, ProviderStats>>
}

/**
 * Default memory location: `$CORIDIS_DATA_DIR/search-policy.json` (the `dsh`
 * launcher points it at `<repo>/.dsh`), falling back to `<cwd>/.coridis-home`.
 */
export function defaultStorePath(
  env: NodeJS.ProcessEnv = process.env,
  cwd = process.cwd(),
): string {
  const dataDir = env.CORIDIS_DATA_DIR
  return dataDir !== undefined && dataDir !== ''
    ? join(resolve(dataDir), 'search-policy.json')
    : join(cwd, '.coridis-home', 'search-policy.json')
}

/**
 * Read the memory file. A missing file starts fresh; a corrupt or incompatible
 * file is renamed to `*.corrupt-<ts>` and also starts fresh, so startup never
 * fails on memory.
 */
export function loadPolicyFile(
  file: string,
  now = Date.now(),
): PolicyFile | undefined {
  let source: string
  try {
    source = readFileSync(file, 'utf8')
  } catch {
    return undefined
  }

  let parsed: unknown
  try {
    parsed = JSON.parse(source)
  } catch {
    backup(file, now)
    return undefined
  }
  if (
    typeof parsed !== 'object'
    || parsed === null
    || (parsed as { version?: unknown }).version !== STORE_VERSION
    || typeof (parsed as { classes?: unknown }).classes !== 'object'
    || (parsed as { classes?: unknown }).classes === null
  ) {
    backup(file, now)
    return undefined
  }

  const classes: Record<string, Record<string, ProviderStats>> = {}
  for (const [cls, bucket] of Object.entries((parsed as PolicyFile).classes)) {
    if (typeof bucket !== 'object' || bucket === null) continue
    const perProvider: Record<string, ProviderStats> = {}
    for (const [providerId, raw] of Object.entries(bucket)) {
      const stats = sanitizeStats(raw)
      if (stats !== undefined) perProvider[providerId] = stats
    }
    if (Object.keys(perProvider).length > 0) classes[cls] = perProvider
  }

  return {
    version: STORE_VERSION,
    updatedAt: numberOr((parsed as { updatedAt?: unknown }).updatedAt, now),
    classes,
  }
}

/** Atomically persist the memory file (write temp, then rename). */
export function savePolicyFile(
  file: string,
  classes: Record<string, Record<string, ProviderStats>>,
  now = Date.now(),
): void {
  const payload: PolicyFile = { version: STORE_VERSION, updatedAt: now, classes }
  mkdirSync(dirname(file), { recursive: true })
  const temporary = `${file}.tmp-${process.pid}`
  writeFileSync(temporary, `${JSON.stringify(payload, null, 2)}\n`, 'utf8')
  renameSync(temporary, file)
}

function sanitizeStats(raw: unknown): ProviderStats | undefined {
  if (typeof raw !== 'object' || raw === null) return undefined
  const value = raw as Record<string, unknown>
  const stats: ProviderStats = {
    samples: numberOr(value.samples, 0),
    hit: numberOr(value.hit, 0),
    empty: numberOr(value.empty, 0),
    errors: numberOr(value.errors, 0),
    rateLimited: numberOr(value.rateLimited, 0),
    reSearch: numberOr(value.reSearch, 0),
    sourceSum: numberOr(value.sourceSum, 0),
    latencyEmaMs: numberOr(value.latencyEmaMs, 1_000),
    lastSampleAt: numberOr(value.lastSampleAt, 0),
    lastHitAt: numberOr(value.lastHitAt, 0),
    lastRateLimitAt: numberOr(value.lastRateLimitAt, 0),
  }
  const hasEvidence = stats.samples > 0
    || stats.hit > 0
    || stats.empty > 0
    || stats.errors > 0
    || stats.reSearch > 0
  return hasEvidence ? stats : undefined
}

function numberOr(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

function backup(file: string, now: number): void {
  try {
    renameSync(file, `${file}.corrupt-${now}`)
  } catch {
    // Keep the original file if it cannot be renamed.
  }
}