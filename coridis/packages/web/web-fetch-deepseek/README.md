# @coridis/web-fetch-deepseek

DeepSeek Fetch provider for `ctx.web`.

**Status: implemented.** Behavior is covered by offline specs in `tests/`.

## Role

Provider for `ctx.web`. It maps the neutral fetch request to
`POST /v1/tools/fetch`, validates the URL (http/https, host required, no
credentials, at most 8192 characters), and maps the `title`/`content`
response back to `WebFetchResult`. The API key is read from
`DEEPSEEK_API_KEY` at request time.

Failures use the shared `WebError` codes (`WEB_UNAUTHORIZED`,
`WEB_QUOTA_EXCEEDED`, `WEB_RATE_LIMITED`, `WEB_UPSTREAM_ERROR`,
`WEB_TIMEOUT`, `WEB_INVALID_REQUEST`). Retries cover 408, 429, 5xx, and
network errors with a fixed 500 ms backoff, capped at 2 s when the service
sends `Retry-After`.

## Configuration

| Field | Default | Meaning |
|---|---|---|
| `id` | `'deepseek'` | Provider id registered on `ctx.web` |
| `apiKeyEnv` | `'DEEPSEEK_API_KEY'` | Environment variable read per request |
| `baseURL` | `'https://api.deepseek.com'` | API base URL |
| `timeoutMs` | `30000` | Per-attempt timeout |
| `maxRetries` | `1` | Retries for 408, 429, 5xx, and network errors |

The provider does not fall back to another fetch backend; `ctx.web`'s
`fetchProvider` config (or an unambiguous single registration) selects it.

## See also

- [web-search design](../../../docs/web-search-design.md)
- [capability seams](../../../docs/capability-seams.md)