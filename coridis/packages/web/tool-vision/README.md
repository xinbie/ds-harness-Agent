# @coridis/tool-vision

Model-facing image tools:

- `read_image`: loads one local or remote image and returns a vision model's
  text description/answer.
- `download_image`: downloads one http(s) image, saves it under the local
  artifact directory, and returns the absolute path plus metadata. This works
  without any vision API key.

**Status: implemented.** Behavior is covered by specs in `tests/`.

## Role

Consumer of `ctx.tools` and `ctx.systemPrompt`. `read_image` does **not**
change the LLM message protocol; the image is sent directly to a provider
vision API and only the text answer returns to the main model.
`download_image` is the media-output layer: it saves the actual file so the
agent can hand the user a path instead of claiming it cannot provide images.

- Inputs: exactly one of `path` (local, confined to `root`) or `url` (http(s)).
- Providers: OpenAI Chat Completions, Anthropic Messages, Gemini generateContent.
- Formats: PNG, JPEG, GIF, WebP (sniffed by magic bytes).
- Guards: byte limit, path/symlink confinement, private-address rejection,
  manual redirect checks, timeout, bounded retries.

See [docs/vision-tool.md](../../../docs/vision-tool.md) for the design,
configuration, security model, and limitations.

## Configuration

```yaml
- id: tool-vision
  name: '@coridis/tool-vision'
  config:
    provider: openai # openai | anthropic | gemini
    model: gpt-4o
    apiKeyEnv: OPENAI_API_KEY
    download: true
```

`download_image` writes to `$CORIDIS_DATA_DIR/artifacts` by default and needs
no key. See [docs/image-download-tool.md](../../../docs/image-download-tool.md).

The key is read from the environment at call time, so it can live in
`~/agent-software/.coridis.env` and never enter the repository.

## See also

- [architecture](../../../docs/architecture.md)
- [capability seams](../../../docs/capability-seams.md)
