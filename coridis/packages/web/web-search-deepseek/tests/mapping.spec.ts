import { describe, expect, it } from 'vitest'
import { WebError } from '@coridis/web'
import {
  DEFAULT_RESULT_COUNT,
  MAX_QUERY_CODE_POINTS,
  MAX_RESULT_COUNT,
  fromWireResponse,
  toWireRequest,
} from '../src/wire.ts'

function errorCode(run: () => unknown): string | undefined {
  try {
    run()
  } catch (error) {
    return error instanceof WebError ? error.code : undefined
  }
  return undefined
}

describe('DeepSeek request mapping', () => {
  it('forwards the query and sends count with need_content false', () => {
    expect(toWireRequest({ query: 'site:example.com "cordis agent"' })).toEqual({
      query: 'site:example.com "cordis agent"',
      count: DEFAULT_RESULT_COUNT,
      need_content: false,
    })
    expect(toWireRequest({ query: 'q', maxResults: 5 }).count).toBe(5)
    expect(toWireRequest({ query: 'q', maxResults: 99 }).count).toBe(MAX_RESULT_COUNT)
    expect(toWireRequest({ query: 'q', maxResults: 0 }).count).toBe(1)
  })

  it('rejects blank queries and queries over the code-point limit', () => {
    expect(errorCode(() => toWireRequest({ query: '   ' }))).toBe('WEB_INVALID_REQUEST')
    expect(errorCode(() => toWireRequest({ query: '😀'.repeat(MAX_QUERY_CODE_POINTS) + 'a' })))
      .toBe('WEB_INVALID_REQUEST')
    expect(toWireRequest({ query: '😀'.repeat(MAX_QUERY_CODE_POINTS) }).query)
      .toBe('😀'.repeat(MAX_QUERY_CODE_POINTS))
  })
})

describe('DeepSeek response mapping', () => {
  it('keeps title, url, snippet, and summary and ignores vendor-only fields', () => {
    expect(fromWireResponse({
      results: [
        {
          title: 'One',
          url: 'https://example.com/1',
          snippet: 'Short.',
          summary: 'A longer summary.',
          content: 'Full page text that v1 must not expose.',
          site_name: 'Example',
          date: '2026-11-16T00:00:00Z',
          rerank_score: 2.4,
          authority: 3,
        },
        { url: 'https://example.com/2' },
        { title: 'No URL', url: '' },
        null,
        { title: 'Snippet only', url: 'https://example.com/3', snippet: 'Only a snippet.' },
      ],
    })).toEqual({
      sources: [
        {
          title: 'One',
          url: 'https://example.com/1',
          snippet: 'Short.',
          summary: 'A longer summary.',
        },
        { title: 'https://example.com/2', url: 'https://example.com/2' },
        {
          title: 'Snippet only',
          url: 'https://example.com/3',
          snippet: 'Only a snippet.',
        },
      ],
    })
  })

  it('returns an empty source list for no matches', () => {
    expect(fromWireResponse({ results: [] })).toEqual({ sources: [] })
  })

  it('rejects responses without a results array', () => {
    expect(errorCode(() => fromWireResponse({}))).toBe('WEB_UPSTREAM_ERROR')
    expect(errorCode(() => fromWireResponse({ results: null }))).toBe('WEB_UPSTREAM_ERROR')
    expect(errorCode(() => fromWireResponse(null))).toBe('WEB_UPSTREAM_ERROR')
  })
})
