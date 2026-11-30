import { describe, expect, it } from 'vitest'
import { classifyQuery } from '../src/classifier.ts'

describe('classifyQuery', () => {
  it('classifies academic, news, tech, and general queries', () => {
    expect(classifyQuery('arxiv 2026 transformer papers')).toBe('academic')
    expect(classifyQuery('这篇论文的 DOI 10.1145/1234.5678')).toBe('academic')
    expect(classifyQuery('最近 AI 论文有什么新研究')).toBe('academic')
    expect(classifyQuery('今天北京天气')).toBe('news')
    expect(classifyQuery('latest deepseek news')).toBe('news')
    expect(classifyQuery('python docker 部署报错')).toBe('tech')
    expect(classifyQuery('cordis 插件教程')).toBe('tech')
    expect(classifyQuery('如何做红烧肉')).toBe('general')
  })

  it('keeps the documented priority order', () => {
    expect(classifyQuery('latest arxiv paper')).toBe('academic')
    expect(classifyQuery('latest python news')).toBe('news')
  })

  it('does not match ascii terms inside larger words', () => {
    expect(classifyQuery('doit')).toBe('general')
  })
})