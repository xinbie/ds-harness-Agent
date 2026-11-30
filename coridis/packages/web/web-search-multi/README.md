# @coridis/web-search-multi

Fan-out merge search provider for `ctx.web`.

**Status: implemented.** Behavior is covered by offline specs in `tests/`.

## Role

A composition provider: one `search()` fans the same neutral request out to
several registered search backends concurrently through
`ctx.web.searchWith()` and merges their sources with URL deduplication.
It is not a vendor client and imports no other provider package.

## Configuration

| Field | Default | Meaning |
|---|---|---|
| `id` | `'multi'` | Provider id registered on `ctx.web` |
| `backends` | `['deepseek', 'tavily', 'serper']` | Backend ids, in merge priority order |
| `maxSources` | `10` | Cap on merged sources |
| `tolerateFailures` | `true` | Partial success still returns; only all-fail raises |
| `timeoutMs` | `30000` | Fan-out timeout per request |

The first occurrence of a URL wins its slot; later backends only fill missing
`summary`/`snippet`/title fields. Enable it with `web.config.searchProvider:
multi` in a profile update; keep the static ids (`deepseek`, `tavily`,
`serper`) for single-backend runs.

## See also

- [web-search multi-backend and dynamic priority design](../../../docs/web-search-backends-policy.md)
- [capability seams](../../../docs/capability-seams.md)