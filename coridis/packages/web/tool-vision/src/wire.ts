/**
 * Provider-neutral wire mapping for the vision tool. Pure functions only:
 * no I/O, no environment access, no retries.
 *
 * @module @coridis/tool-vision/wire
 */

/** Vision API dialects supported by the tool. */
export type VisionProvider = 'openai' | 'anthropic' | 'gemini'

/** Per-provider endpoint defaults. */
export interface ProviderDefaults {
  readonly baseURL: string
  readonly model: string
  readonly apiKeyEnv: string
}

/** Defaults used when the preset does not override a field. */
export const PROVIDER_DEFAULTS: Readonly<Record<VisionProvider, ProviderDefaults>> = {
  openai: {
    baseURL: 'https://api.openai.com/v1',
    model: 'gpt-4o',
    apiKeyEnv: 'OPENAI_API_KEY',
  },
  anthropic: {
    baseURL: 'https://api.anthropic.com',
    model: 'claude-sonnet-5-5',
    apiKeyEnv: 'ANTHROPIC_API_KEY',
  },
  gemini: {
    baseURL: 'https://generativelanguage.googleapis.com',
    model: 'gemini-2.5-pro',
    apiKeyEnv: 'GEMINI_API_KEY',
  },
}

/** One image ready to be embedded in a provider request. */
export interface ImagePayload {
  readonly mimeType: string
  readonly base64: string
}

/** Inputs for one provider request. */
export interface WireInput {
  readonly provider: VisionProvider
  readonly baseURL: string
  readonly model: string
  readonly apiKey: string
  readonly question: string
  readonly image: ImagePayload
  readonly maxTokens: number
}

/** A fully prepared HTTP request. */
export interface WireRequest {
  readonly url: string
  readonly headers: Readonly<Record<string, string>>
  readonly body: unknown
}

/** Text extracted from one provider response. */
export interface WireAnswer {
  readonly text: string
  readonly truncated: boolean
}

/** Whether a runtime value is a supported provider id. */
export function isVisionProvider(value: unknown): value is VisionProvider {
  return value === 'openai' || value === 'anthropic' || value === 'gemini'
}

/** Build the provider-specific request (endpoint, headers, JSON body). */
export function buildWireRequest(input: WireInput): WireRequest {
  const baseURL = input.baseURL.replace(/\/+$/, '')
  switch (input.provider) {
    case 'openai':
      return {
        url: `${baseURL}/chat/completions`,
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${input.apiKey}`,
        },
        body: {
          model: input.model,
          max_tokens: input.maxTokens,
          messages: [{
            role: 'user',
            content: [
              { type: 'text', text: input.question },
              {
                type: 'image_url',
                image_url: { url: `data:${input.image.mimeType};base64,${input.image.base64}` },
              },
            ],
          }],
        },
      }
    case 'anthropic':
      return {
        url: `${baseURL}/v1/messages`,
        headers: {
          'content-type': 'application/json',
          'x-api-key': input.apiKey,
          'anthropic-version': '2023-06-01',
        },
        body: {
          model: input.model,
          max_tokens: input.maxTokens,
          messages: [{
            role: 'user',
            content: [
              {
                type: 'image',
                source: {
                  type: 'base64',
                  media_type: input.image.mimeType,
                  data: input.image.base64,
                },
              },
              { type: 'text', text: input.question },
            ],
          }],
        },
      }
    case 'gemini':
      return {
        url: `${baseURL}/v1beta/models/${encodeURIComponent(input.model)}:generateContent`,
        headers: {
          'content-type': 'application/json',
          'x-goog-api-key': input.apiKey,
        },
        body: {
          contents: [{
            role: 'user',
            parts: [
              { text: input.question },
              { inlineData: { mimeType: input.image.mimeType, data: input.image.base64 } },
            ],
          }],
          generationConfig: { maxOutputTokens: input.maxTokens },
        },
      }
  }
}

/** Parse one provider response into plain text. Throws on empty/blocked output. */
export function parseWireResponse(provider: VisionProvider, payload: unknown): WireAnswer {
  const record = asRecord(payload)
  if (record === undefined) throw new Error('vision provider returned a non-object response')
  switch (provider) {
    case 'openai':
      return parseOpenAI(record)
    case 'anthropic':
      return parseAnthropic(record)
    case 'gemini':
      return parseGemini(record)
  }
}

function parseOpenAI(payload: Record<string, unknown>): WireAnswer {
  const choice = asRecord(asArray(payload.choices)?.[0])
  const message = choice === undefined ? undefined : asRecord(choice.message)
  if (message === undefined) throw new Error('OpenAI returned no message')

  const content = message.content
  let text: string
  if (typeof content === 'string') {
    text = content
  } else {
    const parts = asArray(content) ?? []
    text = parts
      .map(part => {
        if (typeof part === 'string') return part
        const block = asRecord(part)
        return block !== undefined && typeof block.text === 'string' ? block.text : ''
      })
      .filter(part => part !== '')
      .join('\n')
  }

  const trimmed = text.trim()
  if (trimmed === '') throw new Error('OpenAI returned empty text')
  return { text: trimmed, truncated: choice?.finish_reason === 'length' }
}

function parseAnthropic(payload: Record<string, unknown>): WireAnswer {
  const error = asRecord(payload.error)
  if (error !== undefined) {
    const message = typeof error.message === 'string' ? error.message : 'unknown error'
    throw new Error(`Anthropic error: ${message}`)
  }

  const blocks = asArray(payload.content)
  if (blocks === undefined) throw new Error('Anthropic returned no content')
  const text = blocks
    .map(block => {
      const record = asRecord(block)
      return record !== undefined && record.type === 'text' && typeof record.text === 'string'
        ? record.text
        : ''
    })
    .filter(part => part !== '')
    .join('\n')

  const trimmed = text.trim()
  if (trimmed === '') throw new Error('Anthropic returned empty text')
  return { text: trimmed, truncated: payload.stop_reason === 'max_tokens' }
}

function parseGemini(payload: Record<string, unknown>): WireAnswer {
  const feedback = asRecord(payload.promptFeedback)
  if (feedback?.blockReason !== undefined) {
    throw new Error(`Gemini blocked the request: ${String(feedback.blockReason)}`)
  }

  const candidate = asRecord(asArray(payload.candidates)?.[0])
  if (candidate === undefined) throw new Error('Gemini returned no candidates')
  const content = asRecord(candidate.content)
  const parts = asArray(content?.parts) ?? []
  const text = parts
    .map(part => {
      const record = asRecord(part)
      return record !== undefined && typeof record.text === 'string' ? record.text : ''
    })
    .filter(part => part !== '')
    .join('\n')

  const trimmed = text.trim()
  if (trimmed === '') throw new Error('Gemini returned empty text')
  return { text: trimmed, truncated: candidate.finishReason === 'MAX_TOKENS' }
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined
}

function asArray(value: unknown): readonly unknown[] | undefined {
  return Array.isArray(value) ? value : undefined
}
