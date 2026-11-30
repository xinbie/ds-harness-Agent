/**
 * Tavily Extract provider for `ctx.web`. A Service Provider only: it maps the
 * neutral request to Tavily's Extract API and back.
 *
 * @module @coridis/web-fetch-tavily
 */

import type { Context } from '@deepseek-ai/cordis'
import type { WebFetchProvider, WebFetchRequest, WebFetchResult } from '@coridis/web'

/** Cordis plugin name used by loader diagnostics. */
export const name = 'web-fetch-tavily'

/** The seam this provider registers into. */
export const inject = ['web']

/** Provider configuration. */
export interface Config {
  /** Provider id. Defaults to `tavily`. */
  readonly id?: string
  /** Environment variable holding the API key. Defaults to `TAVILY_API_KEY`. */
  readonly apiKeyEnv?: string
  /** Endpoint base URL. Defaults to `https://api.tavily.com`. */
  readonly baseURL?: string
}

/** Register the Tavily extract provider on `ctx.web`. */
export function apply(ctx: Context, config: Config = {}): void {
  const provider = createProvider(config)
  ctx.effect(() => ctx.web.registerFetchProvider(provider), 'web-fetch-tavily.provide')
}

function createProvider(config: Config): WebFetchProvider {
  const id = config.id ?? 'tavily'
  const apiKeyEnv = config.apiKeyEnv ?? 'TAVILY_API_KEY'
  const baseURL = (config.baseURL ?? 'https://api.tavily.com').replace(/\/+$/, '')

  return {
    id,
    async fetch(request: WebFetchRequest): Promise<WebFetchResult> {
      const apiKey = process.env[apiKeyEnv]
      if (!apiKey) {
        throw new Error(`Tavily API key is missing: set ${apiKeyEnv}`)
      }

      const response = await fetch(`${baseURL}/extract`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          api_key: apiKey,
          urls: [request.url],
          extract_depth: 'basic',
          include_images: false,
        }),
        ...(request.signal ? { signal: request.signal } : {}),
      })

      const text = await response.text()
      if (!response.ok) {
        throw new Error(`Tavily extract failed (${response.status}): ${truncate(text)}`)
      }

      let data: TavilyResponse
      try {
        data = JSON.parse(text) as TavilyResponse
      } catch {
        throw new Error(`Tavily returned invalid JSON: ${truncate(text)}`)
      }

      const hit = (data.results ?? []).find(
        result => typeof result.url === 'string' && result.url === request.url,
      ) ?? (data.results ?? [])[0]
      if (hit === undefined) {
        const failed = (data.failed_results ?? []).find(
          result => typeof result.url === 'string' && result.url === request.url,
        )
        const reason = failed !== undefined && typeof failed.error === 'string' && failed.error !== ''
          ? failed.error
          : 'no extractable content'
        throw new Error(`Tavily extract failed for ${request.url}: ${truncate(reason)}`)
      }

      const url = typeof hit.url === 'string' && hit.url !== '' ? hit.url : request.url
      if (typeof hit.raw_content !== 'string') {
        throw new Error(`Tavily extract returned no content for ${request.url}`)
      }
      return {
        url,
        ...(typeof hit.title === 'string' && hit.title.trim() !== '' ? { title: hit.title } : {}),
        text: hit.raw_content,
      }
    },
  }
}

interface TavilyResponse {
  readonly results?: readonly {
    readonly url?: string
    readonly title?: string
    readonly raw_content?: string
  }[]
  readonly failed_results?: readonly {
    readonly url?: string
    readonly error?: string
  }[]
}

function truncate(text: string, limit = 500): string {
  return text.length <= limit ? text : `${text.slice(0, limit)}…`
}