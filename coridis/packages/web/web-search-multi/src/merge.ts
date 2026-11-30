/**
 * Pure merge logic for the fan-out provider. It deduplicates sources across
 * backends, prefers the richest excerpt, and caps the output.
 *
 * @module @coridis/web-search-multi/merge
 */

import type { WebSearchResult } from '@coridis/web'

interface MutableSource {
  title: string
  url: string
  snippet?: string
  summary?: string
}

/**
 * Merge several backend results into one ranked source list. Later results
 * only fill gaps: the first occurrence of a URL wins the slot, extra fields
 * such as a `summary` for a previously snippet-only hit are adopted.
 */
export function mergeSources(
  results: readonly WebSearchResult[],
  maxSources: number,
): WebSearchResult {
  const merged = new Map<string, MutableSource>()
  const order: string[] = []

  for (const result of results) {
    for (const source of result.sources) {
      const key = dedupeKey(source.url)
      if (key === '') continue
      const existing = merged.get(key)
      if (existing === undefined) {
        merged.set(key, { ...source })
        order.push(key)
      } else {
        if (existing.summary === undefined && source.summary !== undefined) {
          existing.summary = source.summary
        }
        if ((existing.snippet ?? '') === '' && source.snippet !== undefined) {
          existing.snippet = source.snippet
        }
        if (existing.title === existing.url && source.title !== source.url) {
          existing.title = source.title
        }
      }
    }
  }

  return {
    sources: order.slice(0, maxSources).map(key => merged.get(key)!),
  }
}

/** Canonical identity for one hit: URL without fragment, lowercase host. */
function dedupeKey(raw: string): string {
  try {
    const url = new URL(raw)
    url.hash = ''
    url.hostname = url.hostname.toLowerCase()
    return url.href
  } catch {
    return raw.trim()
  }
}