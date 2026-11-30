# @coridis/web-search-serper

Serper (Google Search API) provider for `ctx.web`.

**Status: implemented.** Behavior is covered by offline specs in `tests/`.

## Role

Provider for `ctx.web`. It maps the neutral search request to
`POST /search` on `https://google.serper.dev`, authenticates with the
`X-API-KEY` header, and maps `organic[].title/link/snippet` back to
`WebSearchSource`. Vendor extras such as `knowledgeGraph` are ignored.

Failures use the shared `WebError` codes: 400/413 → `WEB_INVALID_REQUEST`,
401/403 → `WEB_UNAUTHORIZED` (Serper reports a missing key as 403),
402 → `WEB_QUOTA_EXCEEDED`, 429 → `WEB_RATE_LIMITED`, 5xx/network →
`WEB_UPSTREAM_ERROR`, aborts → `WEB_TIMEOUT`. Retries cover 408, 429, 5xx,
and network errors with a fixed 500 ms backoff, capped at 2 s on
`Retry-After`. The free tier is 2,500 queries; 429 on the free tier is
common.

## Configuration

| Field | Default | Meaning |
|---|---|---|
| `id` | `'serper'` | Provider id registered on `ctx.web` |
| `apiKeyEnv` | `'SERPER_API_KEY'` | Environment variable read per request |
| `baseURL` | `'https://google.serper.dev'` | API base URL |
| `timeoutMs` | `30000` | Per-attempt timeout |
| `maxRetries` | `1` | Retries for 429, 5xx, and network errors |

`num` is clamped to 1–10 (default 10); `gl`/`hl` are not sent.

## See also

- [web-search multi-backend and dynamic priority design](../../../docs/web-search-backends-policy.md)
- [capability seams](../../../docs/capability-seams.md)