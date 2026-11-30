# @coridis/tui

The interactive bundle. It plugs into `@coridis/base` and contributes two
rows:

| Row | Name | Contribution |
|---|---|---|
| `tui-startup` | `@coridis/tui/startup` | publishes `ctx.tuiStartup` (workspace/model/session) |
| `tui-runner` | `@coridis/tui` | creates one agent and publishes `ctx.tuiRun` |

`ctx.tuiRun` exposes `agent`, `sessionId`, `submit(text)`, and `dispose()`.
The terminal app in `apps/tui` owns rendering and input; this package never
writes to stdout.

The bundle patch overrides the shared persona with terminal-oriented guidance
and inserts the two rows above. See [`profiles/tui/profile.yml`](../../../profiles/tui/profile.yml).
