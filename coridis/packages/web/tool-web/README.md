# @coridis/tool-web

Model-facing web_search and web_fetch tools over ctx.web.

**Status: implemented.** Behavior is covered by specs in `tests/` under this package.

## Role

Consumer of `ctx.web` and `ctx.tools`. It registers `web_search` and `web_fetch` with schemas,
argument validation, result caps, and the `tools/web` prompt section. Search display prefers a
source's `summary`, falls back to `snippet`, and caps each excerpt at 1200 characters. Malformed
and non-http(s) URLs are rejected before any provider call. The prompt marks search results and
fetched pages as untrusted data.

## See also

- [architecture](../../../docs/architecture.md)
- [capability seams](../../../docs/capability-seams.md)
