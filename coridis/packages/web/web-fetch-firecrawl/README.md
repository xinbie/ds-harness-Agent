# @coridis/web-fetch-firecrawl

Firecrawl scrape provider for `ctx.web`.

**Status: implemented.** Behavior is covered by offline specs in `tests/`.

## Role

Provider for `ctx.web`. It maps the neutral fetch request to
`POST https://api.firecrawl.dev/v2/scrape` (Bearer auth) with
`formats: ["markdown"]`, `onlyMainContent: true`, and
`removeBase64Images: true`, then maps `data.markdown` / `metadata.title` /
`metadata.sourceURL` back to `WebFetchResult`.

Failures use the shared `WebError` codes: 400/413 → `WEB_INVALID_REQUEST`,
401/403 → `WEB_UNAUTHORIZED`, 402 → `WEB_QUOTA_EXCEEDED`,
429 → `WEB_RATE_LIMITED`, 408/5xx/network → `WEB_UPSTREAM_ERROR` (retried),
aborts → `WEB_TIMEOUT`. Retries use a fixed 500 ms backoff, capped at 2 s on
`Retry-After`.

It is not enabled by default in the fetch policy or fan-out: each scrape costs
Firecrawl credits. Select it with `fetchProvider: firecrawl`, or add it to the
policy candidates explicitly.

## Configuration

| Field | Default | Meaning |
|---|---|---|
| `id` | `'firecrawl'` | Provider id registered on `ctx.web` |
| `apiKeyEnv` | `'FIRECRAWL_API_KEY'` | Environment variable read per request |
| `baseURL` | `'https://api.firecrawl.dev'` | API base URL |
| `timeoutMs` | `60000` | Per-attempt timeout |
| `maxRetries` | `1` | Retries for 408, 429, 5xx, and network errors |

## Compliance

Use it only for pages the target site allows you to access; it does not bypass
logins, CAPTCHAs, DRM, or other access controls. Douyin/Bilibili change their
anti-bot rules often, and failures are reported as errors rather than worked
around.

## See also

- [Firecrawl integration design](../../../docs/web-fetch-firecrawl.md)
- [capability seams](../../../docs/capability-seams.md)