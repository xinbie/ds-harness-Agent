# @coridis/tui-theme

Pure terminal styling. It owns the palette from
[`docs/tui-style.md`](../../../docs/tui-style.md), hex → RGB conversion, the
xterm 256 approximation, capability detection, and SGR encoding.

```ts
import { detectColorMode, sgr, theme } from '@coridis/tui-theme'

const mode = detectColorMode()
process.stdout.write(`${sgr({ fg: theme.accentText.rgb, bold: true }, mode)}hi\x1b[0m`)
```

Nothing here depends on Cordis, the render layer, or a terminal. Tests live in
`tests/theme.spec.ts`.
