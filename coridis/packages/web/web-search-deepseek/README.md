# @coridis/web-search-deepseek

DeepSeek Search provider for `ctx.web`.

**Status: implemented.** Behavior is covered by offline specs in `tests/`.

## Role

Provider for `ctx.web`. It maps the neutral search request to
`POST /v1/tools/search`, forwards `query` unchanged, caps `count` at 50, and
always sends `need_content: false`. The API key is read from
`DEEPSEEK_API_KEY` at request time.

It maps `title`, `url`, `snippet`, and `summary` into the neutral
`WebSearchSource`; vendor-only fields such as `content`, `site_name`, and
`rerank_score` are ignored. Failures use the shared `WebError` codes
(`WEB_UNAUTHORIZED`, `WEB_QUOTA_EXCEEDED`, `WEB_RATE_LIMITED`,
`WEB_UPSTREAM_ERROR`, `WEB_TIMEOUT`, `WEB_INVALID_REQUEST`).

## Configuration

| Field | Default | Meaning |
|---|---|---|
| `id` | `'deepseek'` | Provider id registered on `ctx.web` |
| `apiKeyEnv` | `'DEEPSEEK_API_KEY'` | Environment variable read per request |
| `baseURL` | `'https://api.deepseek.com'` | API base URL |
| `timeoutMs` | `30000` | Per-attempt timeout |
| `maxRetries` | `1` | Retries for 408, 429, 5xx, and network errors |

Retries use a fixed 500 ms backoff, capped at 2 s when the service sends
`Retry-After`. The provider does not do client-side QPS limiting and does not
fall back to another vendor.

## See also

- [web-search design](../../../docs/web-search-design.md)
- [capability seams](../../../docs/capability-seams.md)
