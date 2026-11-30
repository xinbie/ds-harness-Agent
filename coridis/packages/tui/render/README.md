# @coridis/tui-render

The terminal rendering primitives behind `apps/tui`.

| Module | Responsibility |
|---|---|
| `cell.ts` / `buffer.ts` | fixed-size cell grid; wide characters own a continuation cell |
| `layout.ts` | rectangle splits and insets |
| `text.ts` / `width.ts` | wcwidth-style display width, truncation, word wrap |
| `renderer.ts` | full first frame, then row-level ANSI diffs |
| `input.ts` | raw bytes → logical keys, including arrows and bracketed paste |
| `screen.ts` | alt-screen / cursor / synchronized-output sequences |

Components depend on this package and `@coridis/tui-theme`; this package does
not depend on components or Cordis.
