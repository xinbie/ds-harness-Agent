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

describe('Serper request mapping', () => {
  it('forwards the query as q with a clamped num', () => {
    expect(toWireRequest({ query: 'site:example.com "cordis agent"' })).toEqual({
      q: 'site:example.com "cordis agent"',
      num: DEFAULT_RESULT_COUNT,
    })
    expect(toWireRequest({ query: 'q', maxResults: 5 }).num).toBe(5)
    expect(toWireRequest({ query: 'q', maxResults: 99 }).num).toBe(MAX_RESULT_COUNT)
    expect(toWireRequest({ query: 'q', maxResults: 0 }).num).toBe(1)
  })

  it('rejects blank queries and queries over the code-point limit', () => {
    expect(errorCode(() => toWireRequest({ query: '   ' }))).toBe('WEB_INVALID_REQUEST')
    expect(errorCode(() => toWireRequest({ query: '😀'.repeat(MAX_QUERY_CODE_POINTS) + 'a' })))
      .toBe('WEB_INVALID_REQUEST')
    expect(toWireRequest({ query: '😀'.repeat(MAX_QUERY_CODE_POINTS) }).q)
      .toBe('😀'.repeat(MAX_QUERY_CODE_POINTS))
  })
})

describe('Serper response mapping', () => {
  it('keeps title, link, and snippet and ignores vendor-only sections', () => {
    expect(fromWireResponse({
      organic: [
        {
          position: 1,
          title: 'One',
          link: 'https://example.com/1',
          snippet: 'First snippet.',
          sitelinks: [{ title: 'More', link: 'https://example.com/more' }],
        },
        { title: 'No link', link: '' },
        { link: 'https://example.com/3' },
        null,
      ],
      knowledgeGraph: { title: 'Ignored', type: 'Website' },
    })).toEqual({
      sources: [
        { title: 'One', url: 'https://example.com/1', snippet: 'First snippet.' },
        { title: 'https://example.com/3', url: 'https://example.com/3' },
      ],
    })
  })

  it('returns an empty source list for no organic results', () => {
    expect(fromWireResponse({ organic: [] })).toEqual({ sources: [] })
    expect(fromWireResponse({})).toEqual({ sources: [] })
  })

  it('rejects responses without an organic array', () => {
    expect(errorCode(() => fromWireResponse({ organic: null }))).toBe('WEB_UPSTREAM_ERROR')
    expect(errorCode(() => fromWireResponse(null))).toBe('WEB_UPSTREAM_ERROR')
  })
})