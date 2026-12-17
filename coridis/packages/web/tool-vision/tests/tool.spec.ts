import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SystemPromptService } from '@coridis/system-prompt'
import { ToolsService } from '@coridis/tools'
import type { ToolExecutionResult } from '@coridis/tools'
import * as toolVision from '../src/index.ts'
import type { Config } from '../src/index.ts'

const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4])

let root: string
let ctx: Context

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'coridis-vision-tool-'))
  await writeFile(join(root, 'a.png'), PNG)
  vi.stubEnv('TEST_VISION_KEY', 'secret-key')
  ctx = new Context()
  await ctx.plugin(SystemPromptService)
  await ctx.plugin(ToolsService)
})

afterEach(async () => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
  await rm(root, { recursive: true, force: true })
})

async function mount(config: Config = {}): Promise<void> {
  await ctx.plugin(toolVision, {
    provider: 'openai',
    baseURL: 'https://vision.test/v1',
    model: 'vision-test',
    apiKeyEnv: 'TEST_VISION_KEY',
    root,
    maxBytes: 1_024,
    ...config,
  })
}

async function run(
  name: string,
  args: Readonly<Record<string, unknown>>,
): Promise<ToolExecutionResult> {
  const [result] = await ctx.tools.execute([{ name, args }])
  if (result === undefined) throw new Error(`${name} returned no result`)
  return result
}

function text(result: ToolExecutionResult): string {
  const block = result.content[0]
  return block?.type === 'text' ? block.text : ''
}

function openAIResponse(content: string, finishReason = 'stop'): Response {
  return new Response(JSON.stringify({
    choices: [{ message: { content }, finish_reason: finishReason }],
  }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  })
}

describe('read_image tool', () => {
  it('registers the tool and prompt guidance', async () => {
    await mount()
    expect(ctx.tools.get('read_image')).toBeDefined()
    const system = (await ctx.systemPrompt.assemble({})).system
    expect(system).toContain('`read_image`')
    expect(system).toContain('untrusted data')
  })

  it('reads a local image and sends a data URL to OpenAI', async () => {
    const fetchMock = vi.fn(async (..._args: Parameters<typeof fetch>) => openAIResponse('A cat.'))
    vi.stubGlobal('fetch', fetchMock)
    await mount()

    const result = await run('read_image', { path: 'a.png', question: 'What is this?' })
    expect(result.isError).toBe(false)
    expect(text(result)).toBe('A cat.')

    const call = fetchMock.mock.calls[0] as unknown as [string, RequestInit] | undefined
    if (call === undefined) throw new Error('fetch was not called')
    expect(call[0]).toBe('https://vision.test/v1/chat/completions')
    expect((call[1].headers as Record<string, string>).authorization).toBe('Bearer secret-key')

    const body = JSON.parse(String(call[1].body)) as {
      model: string
      messages: readonly { content: readonly Record<string, unknown>[] }[]
    }
    expect(body.model).toBe('vision-test')
    const content = body.messages[0]?.content ?? []
    expect(content[1]).toEqual({
      type: 'image_url',
      image_url: { url: `data:image/png;base64,${Buffer.from(PNG).toString('base64')}` },
    })
  })

  it('downloads a URL image and then calls the vision API', async () => {
    const fetchMock = vi.fn(async (...args: Parameters<typeof fetch>) => {
      const [input] = args
      const url = typeof input === 'string'
        ? input
        : input instanceof URL
          ? input.href
          : input.url
      return url.startsWith('https://images.test/')
        ? new Response(PNG, { status: 200 })
        : openAIResponse('Remote image.')
    })
    vi.stubGlobal('fetch', fetchMock)
    await mount()

    const result = await run('read_image', { url: 'https://images.test/a.png' })
    expect(result.isError).toBe(false)
    expect(text(result)).toBe('Remote image.')
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('caps long answers', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => openAIResponse('a'.repeat(50))))
    await mount({ maxOutputChars: 10 })
    const capped = await run('read_image', { path: 'a.png' })
    expect(text(capped)).toContain('aaaaaaaaaa\n\n[truncated at 10 characters]')
  })

  it('marks provider truncation', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => openAIResponse('short', 'length')))
    await mount()
    const truncated = await run('read_image', { path: 'a.png' })
    expect(text(truncated)).toBe('short\n\n[truncated by provider: max output tokens reached]')
  })

  it('fails clearly when the key is missing', async () => {
    vi.stubEnv('TEST_VISION_KEY', '')
    const fetchMock = vi.fn(async (..._args: Parameters<typeof fetch>) => openAIResponse('x'))
    vi.stubGlobal('fetch', fetchMock)
    await mount()

    const result = await run('read_image', { path: 'a.png' })
    expect(result.isError).toBe(true)
    expect(text(result)).toContain('TEST_VISION_KEY')
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('does not retry a 400 and retries a 429 once', async () => {
    const bad = vi.fn(async (..._args: Parameters<typeof fetch>) => new Response('bad request', {
      status: 400,
    }))
    vi.stubGlobal('fetch', bad)
    await mount()
    const rejected = await run('read_image', { path: 'a.png' })
    expect(rejected.isError).toBe(true)
    expect(text(rejected)).toContain('vision request failed (400)')
    expect(bad).toHaveBeenCalledTimes(1)

    const slow = vi.fn()
      .mockResolvedValueOnce(new Response('slow down', {
        status: 429,
        headers: { 'retry-after': '0' },
      }))
      .mockResolvedValueOnce(openAIResponse('recovered'))
    vi.stubGlobal('fetch', slow)
    const recovered = await run('read_image', { path: 'a.png' })
    expect(text(recovered)).toBe('recovered')
    expect(slow).toHaveBeenCalledTimes(2)
  })

  it('validates path/url exclusivity and URL policy', async () => {
    await mount({ allowUrl: false })
    const neither = await run('read_image', {})
    expect(neither.isError).toBe(true)
    expect(text(neither)).toContain('exactly one')

    const both = await run('read_image', { path: 'a.png', url: 'https://images.test/a.png' })
    expect(both.isError).toBe(true)
    expect(text(both)).toContain('exactly one')

    const url = await run('read_image', { url: 'https://images.test/a.png' })
    expect(url.isError).toBe(true)
    expect(text(url)).toContain('URL input is disabled')
  })

  it('rejects paths outside the root and unsupported formats', async () => {
    await mount()
    const outside = await run('read_image', { path: '/etc/hostname' })
    expect(outside.isError).toBe(true)
    expect(text(outside)).toContain('outside the workspace root')

    await writeFile(join(root, 'fake.png'), 'not an image')
    const fake = await run('read_image', { path: 'fake.png' })
    expect(fake.isError).toBe(true)
    expect(text(fake)).toContain('unsupported image format')
  })

  it('can be disabled', async () => {
    await mount({ enabled: false })
    expect(ctx.tools.get('read_image')).toBeUndefined()
  })
})
