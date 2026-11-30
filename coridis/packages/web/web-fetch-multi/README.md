# @coridis/web-fetch-multi

Fan-out fetch provider for `ctx.web`.

**Status: implemented.** Behavior is covered by offline specs in `tests/`.

## Role

The fetch analogue of `@coridis/web-search-multi`: one `fetch()` calls every
configured extractor in parallel through `ctx.web.fetchWith()`. Unlike search,
all backends return the same page, so the provider does not concatenate
anything — it keeps the **richest successful extraction** (body length
dominates, a title adds a small bonus, backend order breaks ties). It imports
no provider package.

## Configuration

| Field | Default | Meaning |
|---|---|---|
| `id` | `'multi'` | Provider id registered on `ctx.web` |
| `backends` | `['deepseek', 'tavily', 'http']` | Extractors to run in parallel |
| `tolerateFailures` | `true` | Partial success still returns; only all-fail raises |
| `timeoutMs` | `30000` | Fan-out timeout per request |

Enable it with `web.config.fetchProvider: multi`.

## See also

- [web-fetch backends and routing design](../../../docs/web-fetch-backends-policy.md)
- [capability seams](../../../docs/capability-seams.md)