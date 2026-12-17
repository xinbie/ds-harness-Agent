# @coridis/web-fetch-policy

Adaptive fetch routing policy for `ctx.web`.

**Status: implemented.** Behavior is covered by offline specs in `tests/`.

## Role

The fetch analogue of `@coridis/web-search-policy`. With
`fetchProvider: policy`, `ctx.web.fetch()` delegates to `ctx.fetchPolicy`:

1. classify the target URL (`academic` / `news` / `tech` / `general`) by host
   and path;
2. score each extractor from decayed per-class statistics (usable body text,
   empty pages, errors, rate limits, re-fetches, latency);
3. pick one via softmax sampling (`exploration`) or argmax;
4. call it through `ctx.web.fetchWith()`, record the outcome, return it.

Rate-limited extractors cool down (default 30s). Re-fetching the same URL
within `reFetchMs` counts as an invalid extraction for the extractor that
served the previous attempt. A failed attempt is recorded, then the policy
tries the next eligible extractor (`fallbacks`, default 1) so one flaky
extractor does not fail the whole `web_fetch` call.

## Memory

`${CORIDIS_DATA_DIR}/fetch-policy.json` (the `dsh` launcher sets this to
`<repo>/.dsh`; otherwise `<cwd>/.coridis-home`). Numbers only — no URLs, page
text, paths, or keys. Corrupt files are renamed to `*.corrupt-<ts>`. Writes are
debounced and atomic.

## Configuration

| Field | Default | Meaning |
|---|---|---|
| `candidates` | `['deepseek', 'tavily', 'http']` | Extractors considered |
| `exploration` | `0.15` | Softmax temperature; `0` always picks the best |
| `halfLifeMs` | `300000` | Statistics decay half-life |
| `cooldownMs` | `30000` | Rate-limit cooldown |
| `burstMs` | `5000` | Window for the quick-hit bonus |
| `reFetchMs` | `120000` | Window for re-fetch detection |
| `fallbacks` | `1` | Extra extractors tried when the chosen one fails |
| `weights` | none | Initial score bonus per provider id |
| `persist` | `true` | Write the memory file |
| `storePath` | env-based | Explicit memory file path |

## See also

- [web-fetch backends and routing design](../../../docs/web-fetch-backends-policy.md)
- [capability seams](../../../docs/capability-seams.md)