# @coridis/tui-components

Stateless drawing functions for the coridis TUI. Each component receives a
`CellBuffer`, a `Rect`, and plain props; none of them reads process state or
talks to the agent.

| Component | Role |
|---|---|
| `banner` | coral pixel mark, product version, model/effort/billing, workspace |
| `composer` | borderless `> ` prompt, block caret, wrapped input, scrolling |
| `transcript` | user/assistant/tool/system/error scrollback, running marker |
| `status-bar` | blue mode badge, shortcut hints, right-aligned updater status |
| `chips`, `diff`, `approval` | shared inline elements |

`sidebar`, `hero`, and the card/toolbar composer are retained from the previous
Codex/DSH-style shell. The current Claude Code-style layout does not use them;
see [`docs/tui-style.md`](../../../docs/tui-style.md).

Colors come exclusively from `@coridis/tui-theme` tokens via `paint()`.
