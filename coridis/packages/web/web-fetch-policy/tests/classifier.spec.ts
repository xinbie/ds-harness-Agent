import { describe, expect, it } from 'vitest'
import { classifyUrl } from '../src/classifier.ts'

describe('classifyUrl', () => {
  it('classifies academic URLs', () => {
    expect(classifyUrl('https://arxiv.org/abs/2601.12345')).toBe('academic')
    expect(classifyUrl('https://doi.org/10.1145/1234.5678')).toBe('academic')
    expect(classifyUrl('https://cs.stanford.edu/~person/paper')).toBe('academic')
    expect(classifyUrl('https://example.com/publication/42')).toBe('academic')
  })

  it('classifies news URLs', () => {
    expect(classifyUrl('https://www.reuters.com/business/tech')).toBe('news')
    expect(classifyUrl('https://example.com/news/2026/story')).toBe('news')
    expect(classifyUrl('https://news.example.com/latest')).toBe('news')
  })

  it('classifies tech URLs', () => {
    expect(classifyUrl('https://github.com/cordiverse/cordis')).toBe('tech')
    expect(classifyUrl('https://docs.example.com/guide')).toBe('tech')
    expect(classifyUrl('https://example.com/docs/api')).toBe('tech')
  })

  it('falls back to general for other and malformed URLs', () => {
    expect(classifyUrl('https://example.com/about')).toBe('general')
    expect(classifyUrl('not a url')).toBe('general')
  })
})