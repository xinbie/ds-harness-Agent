# @coridis/tool-ocr

Model-facing `ocr` tool: extracts text from one local image or PDF with
Tesseract and Poppler. No API key, no network, no upload.

**Status: implemented.** Behavior is covered by specs in `tests/`.

## Role

Consumer of `ctx.tools` and `ctx.systemPrompt`. It registers `ocr` with a
path-confinement policy, PDF page parsing, bounded page counts, and subprocess
timeouts. It does not use `ctx.fs` (text-only) and does not change the LLM
message protocol.

## System dependencies

```sh
apt-get install -y tesseract-ocr tesseract-ocr-chi-sim poppler-utils
```

| Command | Use |
|---|---|
| `tesseract` | image OCR |
| `pdftoppm` | PDF page → PNG |
| `pdfinfo` | PDF page count |
| `pdftotext` | prefer the PDF text layer before OCR |

## Tool

```text
ocr(path, pages?, lang?)
```

- `path`: local image (PNG/JPEG/GIF/WebP/BMP/TIFF) or PDF, confined to `root`;
- `pages`: PDF only, e.g. `"1-5,8"`; defaults to the first `maxPages` pages;
- `lang`: Tesseract language, default `chi_sim+eng`.

Output carries `# OCR: <path>` and `[page N]` markers. Text is capped by
`maxOutputChars`.

## Configuration

```yaml
- id: tool-ocr
  name: '@coridis/tool-ocr'
  config:
    lang: chi_sim+eng
    dpi: 200
    maxPages: 20
```

Key limits: `maxBytes` (20 MiB), `maxPages` (20), `timeoutMs` (120 s). All
commands run through `execFile` without a shell.

See [docs/ocr-tool.md](../../../docs/ocr-tool.md) for the full design and
limitations.

## See also

- [vision-tool.md](../../../docs/vision-tool.md) — optional cloud vision path
- [architecture](../../../docs/architecture.md)
- [capability seams](../../../docs/capability-seams.md)
