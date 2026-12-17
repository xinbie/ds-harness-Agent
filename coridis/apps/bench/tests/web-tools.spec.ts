import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { extractRelevant } from '../src/extract.ts'
import { createBenchTools } from '../src/tools.ts'
import type { BenchWebService } from '../src/tools.ts'

let root: string

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'coridis-bench-web-'))
})

afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

const toolsets = new WeakMap<BenchWebService, ReturnType<typeof createBenchTools>>()

async function run(
  name: string,
  args: Readonly<Record<string, unknown>>,
  service: BenchWebService,
): Promise<string> {
  let tools = toolsets.get(service)
  if (tools === undefined) {
    tools = createBenchTools(root, {
      allowShell: false,
      web: { service, search: true, fetch: true },
    })
    toolsets.set(service, tools)
  }
  const tool = tools.find(definition => definition.name === name)
  if (tool === undefined) throw new Error(`missing tool ${name}`)
  const result = await tool.execute(args, { name, args })
  const block = result.content[0]
  return block?.type === 'text' ? block.text : ''
}

function service(): {
  service: BenchWebService
  search: ReturnType<typeof vi.fn>
  fetchPage: ReturnType<typeof vi.fn>
} {
  const search = vi.fn(async () => ({
    sources: [
      { title: 'First', url: 'https://example.test/1', summary: 'answer evidence '.repeat(80) },
      { title: 'Second', url: 'https://example.test/2', snippet: 'short snippet' },
    ],
  }))
  const fetchPage = vi.fn(async (request: { url: string }) => ({
    url: request.url,
    title: 'Page title',
    text: [
      'This paragraph is unrelated filler about something else entirely.',
      'The landing date is 2023-09-24 at 8:52 MDT.',
      'Another unrelated paragraph with no useful details.',
      'The Utah Test and Training Range is the landing site.',
    ].join('\n'),
  }))
  return { service: { search, fetch: fetchPage }, search, fetchPage }
}

describe('bench web_search', () => {
  it('formats sources and caches repeated queries', async () => {
    const fake = service()
    const first = await run('web_search', { query: 'landing date' }, fake.service)
    expect(first).toContain('1. First')
    expect(first).toContain('https://example.test/1')
    expect(first).toContain('2. Second')
    expect(first.length).toBeLessThan(2_500)

    const second = await run('web_search', { query: '  Landing   DATE ' }, fake.service)
    expect(second).toContain('[cached]')
    expect(second).toContain('https://example.test/1')
    expect(fake.search).toHaveBeenCalledTimes(1)
  })

  it('caps max_results at three and reports empty results', async () => {
    const fake = service()
    await run('web_search', { query: 'q', max_results: 99 }, fake.service)
    expect(fake.search).toHaveBeenCalledWith({ query: 'q', maxResults: 3 })

    fake.search.mockResolvedValueOnce({ sources: [] })
    expect(await run('web_search', { query: 'nothing' }, fake.service))
      .toBe('No web results for "nothing".')
  })
})

describe('bench web_fetch', () => {
  it('returns only excerpts relevant to focus', async () => {
    const fake = service()
    const output = await run('web_fetch', {
      url: 'https://example.test/page',
      focus: 'landing date 2023 Utah Test and Training Range',
    }, fake.service)
    expect(output).toContain('Page title')
    expect(output).toContain('2023-09-24')
    expect(output).toContain('Utah Test and Training Range')
    expect(output).not.toContain('unrelated filler')
    expect(output.length).toBeLessThan(1_500)
  })

  it('caches repeated URLs and avoids a second fetch', async () => {
    const fake = service()
    await run('web_fetch', { url: 'https://example.test/page', focus: 'date' }, fake.service)
    const second = await run('web_fetch', { url: 'https://example.test/page#x' }, fake.service)
    expect(second).toContain('[cached]')
    expect(fake.fetchPage).toHaveBeenCalledTimes(1)
  })

  it('falls back to the secondary fetcher when the primary fails', async () => {
    const primary = vi.fn(async () => { throw new Error('Firecrawl returned no markdown content') })
    const fallback = vi.fn(async (request: { url: string }) => ({
      url: request.url,
      title: 'Fallback page',
      text: 'The requested date is 2026-10-01.',
    }))
    const tools = createBenchTools(root, {
      allowShell: false,
      web: {
        service: { search: vi.fn(), fetch: primary },
        search: false,
        fetch: true,
        fallback: { fetch: fallback },
      },
    })
    const tool = tools.find(definition => definition.name === 'web_fetch')
    if (tool === undefined) throw new Error('missing web_fetch')
    const result = await tool.execute(
      { url: 'https://example.test/rfc', focus: 'date' },
      { name: 'web_fetch', args: {} },
    )
    const block = result.content[0]
    expect(block?.type === 'text' ? block.text : '').toContain('2026-10-01')
    expect(primary).toHaveBeenCalledTimes(1)
    expect(fallback).toHaveBeenCalledTimes(1)
  })

  it('rejects malformed and non-http URLs', async () => {
    const fake = service()
    await expect(run('web_fetch', { url: 'not a url' }, fake.service))
      .rejects.toThrow(/not a valid URL/)
    await expect(run('web_fetch', { url: 'file:///etc/passwd' }, fake.service))
      .rejects.toThrow(/only http\(s\)/)
    expect(fake.fetchPage).not.toHaveBeenCalled()
  })
})

describe('relevance extraction', () => {
  it('keeps matching sentences and drops unrelated ones', () => {
    const text = 'Alpha unrelated.\nThe answer is 42 on 2026-12-04.\nBeta filler.'
    const excerpt = extractRelevant(text, 'answer 42', 1_000)
    expect(excerpt).toContain('42')
    expect(excerpt).not.toContain('Alpha unrelated')
  })

  it('falls back to the beginning without focus and caps the output', () => {
    const text = 'x'.repeat(5_000)
    expect(extractRelevant(text, undefined, 1_200)).toHaveLength(1_201)
  })
})
