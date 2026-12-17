import { describe, expect, it } from 'vitest'
import { WebError } from '@coridis/web'
import { fromWireResponse, toWireRequest } from '../src/wire.ts'

function code(run: () => unknown): string | undefined {
  try {
    run()
  } catch (error) {
    return error instanceof WebError ? error.code : undefined
  }
  return undefined
}

describe('Firecrawl request mapping', () => {
  it('sends the documented scrape body', () => {
    expect(toWireRequest({ url: 'https://www.bilibili.com/video/BV1' })).toEqual({
      url: 'https://www.bilibili.com/video/BV1',
      formats: ['markdown'],
      onlyMainContent: true,
      removeBase64Images: true,
    })
  })

  it('rejects malformed and non-http URLs', () => {
    expect(code(() => toWireRequest({ url: 'not a url' }))).toBe('WEB_INVALID_REQUEST')
    expect(code(() => toWireRequest({ url: 'file:///etc/passwd' }))).toBe('WEB_INVALID_REQUEST')
    expect(code(() => toWireRequest({ url: '/relative' }))).toBe('WEB_INVALID_REQUEST')
  })
})

describe('Firecrawl response mapping', () => {
  it('maps markdown, title, and sourceURL', () => {
    expect(fromWireResponse({
      success: true,
      data: {
        markdown: '# Title\n\nBody.',
        metadata: { title: 'Page title', sourceURL: 'https://example.com/final' },
      },
    }, 'https://example.com/start')).toEqual({
      url: 'https://example.com/final',
      title: 'Page title',
      text: '# Title\n\nBody.',
    })
  })

  it('accepts an array title and falls back to the requested URL', () => {
    expect(fromWireResponse({
      success: true,
      data: {
        markdown: 'Body.',
        metadata: { title: ['', 'Real title'], sourceURL: '' },
      },
    }, 'https://example.com/start')).toEqual({
      url: 'https://example.com/start',
      title: 'Real title',
      text: 'Body.',
    })
  })

  it('omits a missing title', () => {
    expect(fromWireResponse({
      success: true,
      data: { markdown: 'Body.' },
    }, 'https://example.com')).toEqual({
      url: 'https://example.com',
      text: 'Body.',
    })
  })

  it('rejects failed, empty, and malformed responses', () => {
    expect(code(() => fromWireResponse({
      success: false,
      error: 'Blocked by site policy',
    }, 'https://example.com'))).toBe('WEB_UPSTREAM_ERROR')
    expect(code(() => fromWireResponse({
      success: true,
      data: { markdown: '   ' },
    }, 'https://example.com'))).toBe('WEB_UPSTREAM_ERROR')
    expect(code(() => fromWireResponse({ success: true, data: {} }, 'https://example.com')))
      .toBe('WEB_UPSTREAM_ERROR')
    expect(code(() => fromWireResponse(null, 'https://example.com'))).toBe('WEB_UPSTREAM_ERROR')
  })
})