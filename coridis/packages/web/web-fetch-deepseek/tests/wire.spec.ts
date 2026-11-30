import { describe, expect, it } from 'vitest'
import { WebError } from '@coridis/web'
import { MAX_URL_LENGTH, fromWireResponse, toWireRequest } from '../src/wire.ts'

function errorCode(run: () => unknown): string | undefined {
  try {
    run()
  } catch (error) {
    return error instanceof WebError ? error.code : undefined
  }
  return undefined
}

describe('DeepSeek fetch request mapping', () => {
  it('passes a plain http(s) URL through', () => {
    expect(toWireRequest({ url: 'https://example.com/article' }))
      .toEqual({ url: 'https://example.com/article' })
  })

  it('rejects malformed, non-http, hostless, and credentialed URLs', () => {
    expect(errorCode(() => toWireRequest({ url: 'not a url' }))).toBe('WEB_INVALID_REQUEST')
    expect(errorCode(() => toWireRequest({ url: 'file:///etc/passwd' }))).toBe('WEB_INVALID_REQUEST')
    expect(errorCode(() => toWireRequest({ url: '/relative/path' }))).toBe('WEB_INVALID_REQUEST')
    expect(errorCode(() => toWireRequest({ url: 'https://user:secret@example.com/x' })))
      .toBe('WEB_INVALID_REQUEST')
    expect(errorCode(() => toWireRequest({ url: `https://example.com/${'a'.repeat(MAX_URL_LENGTH)}` })))
      .toBe('WEB_INVALID_REQUEST')
  })
})

describe('DeepSeek fetch response mapping', () => {
  it('keeps the title and maps content to text', () => {
    expect(fromWireResponse(
      { title: 'Example article', content: '# Example\n\nBody.' },
      'https://example.com/article',
    )).toEqual({
      url: 'https://example.com/article',
      title: 'Example article',
      text: '# Example\n\nBody.',
    })
  })

  it('omits a blank title but keeps the page text', () => {
    expect(fromWireResponse({ title: '', content: 'Body only.' }, 'https://example.com/b'))
      .toEqual({ url: 'https://example.com/b', text: 'Body only.' })
  })

  it('rejects responses without a content string', () => {
    expect(errorCode(() => fromWireResponse({ title: 'No content' }, 'https://example.com')))
      .toBe('WEB_UPSTREAM_ERROR')
    expect(errorCode(() => fromWireResponse(null, 'https://example.com')))
      .toBe('WEB_UPSTREAM_ERROR')
  })
})