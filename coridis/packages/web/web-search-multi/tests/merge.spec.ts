import { describe, expect, it } from 'vitest'
import { mergeSources } from '../src/merge.ts'

describe('mergeSources', () => {
  it('deduplicates by canonical URL and adopts richer excerpts', () => {
    expect(mergeSources([
      {
        sources: [
          { title: 'Hit', url: 'https://example.com/x', snippet: 'Short.' },
          { title: '', url: '', snippet: 'Dropped.' },
        ],
      },
      {
        sources: [
          { title: 'Hit', url: 'https://EXAMPLE.com/x#frag', summary: 'Long summary.' },
          { title: 'Other', url: 'https://example.com/y' },
        ],
      },
    ], 10)).toEqual({
      sources: [
        { title: 'Hit', url: 'https://example.com/x', snippet: 'Short.', summary: 'Long summary.' },
        { title: 'Other', url: 'https://example.com/y' },
      ],
    })
  })

  it('caps the merged list', () => {
    expect(mergeSources([
      {
        sources: Array.from({ length: 5 }, (_, index) => ({
          title: `S${index}`,
          url: `https://example.com/${index}`,
        })),
      },
    ], 3).sources.map(source => source.title)).toEqual(['S0', 'S1', 'S2'])
  })

  it('upgrades a title that was only a URL fallback', () => {
    const result = mergeSources([
      { sources: [{ title: 'https://example.com/x', url: 'https://example.com/x' }] },
      { sources: [{ title: 'Real Title', url: 'https://example.com/x' }] },
    ], 10)

    expect(result.sources).toEqual([{ title: 'Real Title', url: 'https://example.com/x' }])
  })

  it('returns an empty result for no sources', () => {
    expect(mergeSources([{ sources: [] }], 10)).toEqual({ sources: [] })
    expect(mergeSources([], 10)).toEqual({ sources: [] })
  })
})