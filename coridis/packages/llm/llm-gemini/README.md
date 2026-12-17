# @coridis/llm-gemini

Google Gemini `generateContent` adapter for `ctx.llm`.

**Status: implemented.** Behavior is covered by offline specs in `tests/`.

## Role

Provider for `ctx.llm`. It maps neutral messages to Gemini `contents`
(`user` / `model`) with `systemInstruction`, converts tool calls to
`functionCall` parts and tool results to `functionResponse` parts (matching
call ids back to names), and forwards tool schemas as `functionDeclarations`
(removing JSON Schema keys Gemini rejects, such as `additionalProperties`).
Responses map back to text/tool-call chunks and a finish reason.

## Configuration

| Field | Default | Meaning |
|---|---|---|
| `id` | `'gemini'` | Adapter id |
| `model` | `'gemini-2.5-pro'` | Default model id |
| `models` | `[model]` | Additional model ids served by this adapter |
| `baseURL` | `'https://generativelanguage.googleapis.com'` | API base URL |
| `apiKeyEnv` | `'GEMINI_API_KEY'` | Environment variable read per request |
| `timeoutMs` | `120000` | Request timeout |
| `maxOutputTokens` | unset | Optional `generationConfig.maxOutputTokens` |

Endpoint: `POST /v1beta/models/{model}:generateContent`.

## See also

- [model seam](../../llm/README.md)
- [capability seams](../../../docs/capability-seams.md)