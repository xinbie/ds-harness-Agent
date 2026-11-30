# @coridis/web-search-policy

Adaptive search routing policy for `ctx.web`.

**Status: implemented.** Behavior is covered by offline specs in `tests/`.

## Role

A routing layer, not a vendor client. When the web config selects
`searchProvider: policy`, `ctx.web.search()` delegates to `ctx.searchPolicy`:

1. classify the query (`academic` / `news` / `tech` / `general`);
2. score each candidate backend from decayed per-class statistics
   (hits, empty results, errors, rate limits, re-searchs, latency);
3. pick one via softmax sampling (`exploration`) or argmax;
4. call it through `ctx.web.searchWith()`, record the outcome, and return.

Rate-limited backends cool down (default 30s). A query repeated within
`reSearchMs` counts as a failed retrieval for the backend that served the
previous attempt, which captures "invalid retrieval" without reading Session
events.

## Memory

Statistics persist to `${CORIDIS_DATA_DIR}/search-policy.json` (the `dsh`
launcher sets this to `<repo>/.dsh`; otherwise `<cwd>/.coridis-home`). The file
holds only decayed numeric aggregates and timestamps — no queries, results,
paths, or keys — so it is safe to copy with the project. Corrupt or
incompatible files are renamed to `*.corrupt-<ts>` and ignored. Writes are
debounced and atomic (temp file + rename).

## Configuration

| Field | Default | Meaning |
|---|---|---|
| `candidates` | `['deepseek', 'tavily', 'serper']` | Backends considered for routing |
| `exploration` | `0.15` | Softmax temperature; `0` always picks the best |
| `halfLifeMs` | `300000` | Statistics decay half-life |
| `cooldownMs` | `30000` | Rate-limit cooldown |
| `burstMs` | `5000` | Window for the quick-hit bonus |
| `reSearchMs` | `120000` | Window for re-search detection |
| `weights` | none | Initial score bonus per provider id |
| `persist` | `true` | Write the memory file |
| `storePath` | env-based | Explicit memory file path |

## See also

- [web-search multi-backend and dynamic priority design](../../../docs/web-search-backends-policy.md)
- [capability seams](../../../docs/capability-seams.md)