# @coridis/web-fetch-tavily

Tavily Extract provider for `ctx.web`.

**Status: implemented.** Behavior is covered by specs in `tests/` under this package.

## Role

Provider for `ctx.web`. It maps the neutral fetch request to
`POST https://api.tavily.com/extract`, reads `TAVILY_API_KEY` at request time,
and maps `results[].raw_content` back to `WebFetchResult.text`. Single-URL
requests use Tavily's batch shape (`urls: [one]`); extraction depth is fixed
to `basic` (cheaper; `advanced` is deferred until a consumer needs it). A URL
that Tavily could not retrieve (reported in `failed_results`) raises a
descriptive `Error` naming the URL and Tavily's reason.

## Configuration

| Field | Default | Meaning |
|---|---|---|
| `id` | `'tavily'` | Provider id registered on `ctx.web` |
| `apiKeyEnv` | `'TAVILY_API_KEY'` | Environment variable read per request |
| `baseURL` | `'https://api.tavily.com'` | Endpoint base URL |

## See also

- [web-search multi-backend and dynamic priority design](../../../docs/web-search-backends-policy.md)
- [capability seams](../../../docs/capability-seams.md)