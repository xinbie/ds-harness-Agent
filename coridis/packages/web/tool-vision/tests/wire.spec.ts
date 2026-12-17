import { describe, expect, it } from 'vitest'
import { buildWireRequest, parseWireResponse } from '../src/wire.ts'

const image = { mimeType: 'image/png', base64: 'aW1hZ2U=' }

function requestBody(body: unknown): Record<string, unknown> {
  return body as Record<string, unknown>
}

function firstMessage(body: Record<string, unknown>): Record<string, unknown> {
  const messages = body.messages as readonly Record<string, unknown>[]
  const first = messages[0]
  if (first === undefined) throw new Error('missing message')
  return first
}

describe('vision wire mapping', () => {
  it('builds an OpenAI chat completions request with a data URL', () => {
    const request = buildWireRequest({
      provider: 'openai',
      baseURL: 'https://api.openai.test/v1/',
      model: 'gpt-test',
      apiKey: 'sk-test',
      question: 'What is shown?',
      image,
      maxTokens: 512,
    })

    expect(request.url).toBe('https://api.openai.test/v1/chat/completions')
    expect(request.headers).toMatchObject({ authorization: 'Bearer sk-test' })
    const body = requestBody(request.body)
    expect(body).toMatchObject({ model: 'gpt-test', max_tokens: 512 })

    const content = firstMessage(body).content as readonly Record<string, unknown>[]
    expect(content).toEqual([
      { type: 'text', text: 'What is shown?' },
      {
        type: 'image_url',
        image_url: { url: 'data:image/png;base64,aW1hZ2U=' },
      },
    ])
  })

  it('builds an Anthropic messages request with a base64 source', () => {
    const request = buildWireRequest({
      provider: 'anthropic',
      baseURL: 'https://anthropic.test',
      model: 'claude-test',
      apiKey: 'sk-ant-test',
      question: 'Read the text.',
      image,
      maxTokens: 512,
    })

    expect(request.url).toBe('https://anthropic.test/v1/messages')
    expect(request.headers).toMatchObject({
      'x-api-key': 'sk-ant-test',
      'anthropic-version': '2023-06-01',
    })
    const content = firstMessage(requestBody(request.body)).content as readonly Record<string, unknown>[]
    expect(content[0]).toEqual({
      type: 'image',
      source: { type: 'base64', media_type: 'image/png', data: 'aW1hZ2U=' },
    })
    expect(content[1]).toEqual({ type: 'text', text: 'Read the text.' })
  })

  it('builds a Gemini generateContent request with inlineData', () => {
    const request = buildWireRequest({
      provider: 'gemini',
      baseURL: 'https://gemini.test/',
      model: 'gemini-test',
      apiKey: 'goog-test',
      question: 'Describe it.',
      image,
      maxTokens: 512,
    })

    expect(request.url).toBe('https://gemini.test/v1beta/models/gemini-test:generateContent')
    expect(request.headers).toMatchObject({ 'x-goog-api-key': 'goog-test' })
    expect(requestBody(request.body)).toMatchObject({
      contents: [{
        role: 'user',
        parts: [
          { text: 'Describe it.' },
          { inlineData: { mimeType: 'image/png', data: 'aW1hZ2U=' } },
        ],
      }],
      generationConfig: { maxOutputTokens: 512 },
    })
  })
})

describe('vision response parsing', () => {
  it('reads OpenAI string and array content', () => {
    expect(parseWireResponse('openai', {
      choices: [{ message: { content: ' plain text ' }, finish_reason: 'stop' }],
    })).toEqual({ text: 'plain text', truncated: false })

    expect(parseWireResponse('openai', {
      choices: [{
        message: {
          content: [
            { type: 'text', text: 'line one' },
            { type: 'text', text: 'line two' },
          ],
        },
        finish_reason: 'length',
      }],
    })).toEqual({ text: 'line one\nline two', truncated: true })
  })

  it('reads Anthropic text blocks and flags max_tokens', () => {
    expect(parseWireResponse('anthropic', {
      content: [
        { type: 'text', text: 'hello' },
        { type: 'text', text: 'world' },
      ],
      stop_reason: 'max_tokens',
    })).toEqual({ text: 'hello\nworld', truncated: true })
  })

  it('reads Gemini parts and flags MAX_TOKENS', () => {
    expect(parseWireResponse('gemini', {
      candidates: [{
        content: { parts: [{ text: 'seen' }, { text: 'again' }] },
        finishReason: 'MAX_TOKENS',
      }],
    })).toEqual({ text: 'seen\nagain', truncated: true })
  })

  it('rejects empty, blocked, and malformed responses', () => {
    expect(() => parseWireResponse('openai', { choices: [] }))
      .toThrow(/no message/)
    expect(() => parseWireResponse('openai', {
      choices: [{ message: { content: '   ' } }],
    })).toThrow(/empty text/)
    expect(() => parseWireResponse('anthropic', { error: { message: 'bad key' } }))
      .toThrow(/bad key/)
    expect(() => parseWireResponse('gemini', { promptFeedback: { blockReason: 'SAFETY' } }))
      .toThrow(/SAFETY/)
    expect(() => parseWireResponse('gemini', { candidates: [] }))
      .toThrow(/no candidates/)
    expect(() => parseWireResponse('openai', null))
      .toThrow(/non-object/)
  })
})
