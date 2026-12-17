# @coridis/llm-openai

OpenAI Chat Completions adapter for `ctx.llm`.

**Status: implemented.** Behavior is covered by offline specs in `tests/`.

## Role

Provider for `ctx.llm`. It maps the neutral messages/tools to
`POST {baseURL}/chat/completions` and back (text, `tool_calls`, finish reason).
Any OpenAI-compatible endpoint can be used by overriding `baseURL` and
`model`; the default is OpenAI itself.

## Configuration

| Field | Default | Meaning |
|---|---|---|
| `id` | `'openai'` | Adapter id |
| `model` | `'gpt-4o'` | Default model id |
| `models` | `[model]` | Additional model ids served by this adapter |
| `baseURL` | `'https://api.openai.com/v1'` | Endpoint base URL |
| `apiKeyEnv` | `'OPENAI_API_KEY'` | Environment variable read per request |
| `timeoutMs` | `120000` | Request timeout |

## See also

- [model seam](../../llm/README.md)
- [capability seams](../../../docs/capability-seams.md)