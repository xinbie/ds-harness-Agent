# @coridis/llm-anthropic

Anthropic Messages adapter for `ctx.llm`.

**Status: implemented.** Behavior is covered by offline specs in `tests/`.

## Role

Provider for `ctx.llm`. It maps the neutral messages to Anthropic's
`POST /v1/messages`: system messages become the top-level `system` string,
neutral tool calls become `tool_use` blocks, neutral tool results become
`tool_result` blocks in a user turn, and tool schemas become
`{ name, description, input_schema }`. Responses are mapped back to
text/tool-call chunks plus a finish reason.

## Configuration

| Field | Default | Meaning |
|---|---|---|
| `id` | `'anthropic'` | Adapter id |
| `model` | `'claude-sonnet-5-5'` | Default model id |
| `models` | `[model]` | Additional model ids served by this adapter |
| `baseURL` | `'https://api.anthropic.com'` | API base URL |
| `apiKeyEnv` | `'ANTHROPIC_API_KEY'` | Environment variable read per request |
| `timeoutMs` | `120000` | Request timeout |
| `maxTokens` | `8192` | Required `max_tokens` value |
| `version` | `'2023-06-01'` | `anthropic-version` header |

## See also

- [model seam](../../llm/README.md)
- [capability seams](../../../docs/capability-seams.md)