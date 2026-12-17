# @coridis/tui-app

The `coridis-tui` executable. It boots `profiles/tui` through
`@coridis/app-boot`, gets the live agent from `ctx.tuiRun`, and runs the
terminal loop.

```sh
./dsh --workspace . "summarize README.md"
./dsh --preset minimal
```

The positional text prefills the composer; press `Enter` to submit it.

| Module | Responsibility |
|---|---|
| `args.ts` | option parsing and help/version |
| `profile-boot.ts` | profile/preset resolution + startup override layer |
| `terminal.ts` | raw mode, alt screen, resize/data subscriptions |
| `loop.ts` | input loop, event subscriptions, frame scheduling |
| `keymap.ts` | key → action table |
| `model/` | composer state, app reducer, view projections |
| `bindings/` | Session/agent events → transcript rows |
| `views/` | banner/rule/footer chrome, prompt-at-top screens, help overlay |

The view layer is deliberately pure: `drawState(width, height, state)` returns
a `CellBuffer`, and only `loop.ts` writes to the terminal. The shell is a
single column: banner and top rule, a borderless `> ` prompt at the top of the
panel, transcript below it, then a bottom rule and footer status bar. Visual
rules live in [`docs/tui-style.md`](../../docs/tui-style.md).

## Tool calls

The TUI does not execute tools itself. Submitting a prompt calls
`ctx.tuiRun.submit`; `@coridis/agent-loop` executes the model's tool calls
through `ctx.tools` and appends `tool/call` and `tool/result` Session events.
`bindings/` projects those events into transcript rows, so a call appears as
`▸ web_search {"query":"..."}` and its result as `▸ web_search → ...`.
Long tool results are previewed in the transcript (400 characters / 5 lines)
so a large `web_search` payload cannot push its own call row off screen. The
full `tool/result` content remains in the Session log and in the next model
request.

The `tui` profile includes `@coridis/base`, which always mounts `read`. The
selected preset decides whether `web_search` and `web_fetch` exist:

| Preset | Tools | Search backend | Fetch backend |
|---|---|---|---|
| `standard` (default) | `read`, `web_search`, `web_fetch` | `searchProvider` in `standard.yml` | `fetchProvider` in `standard.yml` |
| `minimal` | `read` | none | none |
| `tavily` | `read`, `web_search`, `web_fetch` | Tavily | `http` (auto-selected) |

`standard.yml` mounts both search providers and both fetch providers, then
selects one per capability with `updates.web.config.searchProvider` /
`fetchProvider`:

```yaml
updates:
  - id: web
    config:
      searchProvider: policy  # policy | multi | deepseek | tavily | serper
      fetchProvider: policy   # policy | multi | deepseek | http | tavily
```

`fetch: policy` (default) routes each URL to one extractor by URL class and
history; its statistics live in `${CORIDIS_DATA_DIR}/fetch-policy.json`.
`fetch: multi` runs DeepSeek Fetch, Tavily Extract, and plain HTTP in parallel
and keeps the richest successful extraction. `fetch: deepseek` uses the
official Fetch API (`POST /v1/tools/fetch`, same `DEEPSEEK_API_KEY`);
`fetch: http` falls back to the keyless plain-HTTP provider; `fetch: tavily`
uses Tavily Extract (`TAVILY_API_KEY`).
`search: policy` (default) routes each query to one backend by class and
history; the statistics live in `${CORIDIS_DATA_DIR}/search-policy.json`
(`./dsh` points this at `<repo>/.dsh`). `search: multi` fans one query out to
DeepSeek, Tavily, and Serper concurrently and merges the sources with URL
deduplication; parts that fail (one backend without a key, for example) are
tolerated as long as at least one backend succeeds. The `tavily` preset
remains a Tavily-only alternative.

```sh
./dsh                      # standard
./dsh --preset minimal     # no web tools
./dsh --preset tavily      # Tavily-only preset
```

`CORIDIS_PRESET_DIR` overrides the `presets/` directory.

## Keys

| Key | Action |
|---|---|
| `Enter` | submit |
| `Shift+Enter` / `Ctrl+J` | newline (Shift+Enter needs terminal support) |
| `?` | toggle help when the prompt is empty; insert `?` otherwise |
| `Ctrl+C` | stop the running turn / quit when idle |
| Mouse wheel | scroll transcript up/down; footer shows the offset |
| Click `[ Stop ]` | stop the running turn |
| `Ctrl+L` | clear transcript |
| `Ctrl+G` | toggle help |
| `Ctrl+D` | quit |
| `Esc` | close help / quit when idle |

## Terminal support

Color detection follows `NO_COLOR`, `COLORTERM`, `FORCE_COLOR`, and
`TERM=*256color`; `--color` and `--no-color` override it. `--ascii` swaps
Unicode glyphs for ASCII fallbacks. An interactive TTY enables raw-mode
editing; non-TTY streams still consume bytes but cannot enter raw mode.
