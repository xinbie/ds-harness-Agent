import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createBenchTools } from '../src/tools.ts'
import type { BenchVisionConfig } from '../src/tools.ts'

const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3])

let root: string

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'coridis-bench-media-'))
})

afterEach(async () => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  await rm(root, { recursive: true, force: true })
})

async function run(
  name: string,
  args: Readonly<Record<string, unknown>>,
  vision?: BenchVisionConfig,
): Promise<string> {
  const tool = createBenchTools(root, {
    allowShell: false,
    ...(vision === undefined ? {} : { vision }),
  }).find(definition => definition.name === name)
  if (tool === undefined) throw new Error(`missing tool ${name}`)
  const result = await tool.execute(args, { name, args })
  const block = result.content[0]
  return block?.type === 'text' ? block.text : ''
}

function vision(): BenchVisionConfig {
  return {
    baseUrl: 'https://bench.test/v1',
    key: 'secret-key',
    timeoutMs: 5_000,
    fallbackModel: 'deepseek-chat',
  }
}

describe('bench read_image tool', () => {
  it('sends a local image to the Runner endpoint as a data URL', async () => {
    const { writeFile } = await import('node:fs/promises')
    await writeFile(join(root, 'a.png'), PNG)
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({
      choices: [{ message: { content: '3 dice' }, finish_reason: 'stop' }],
    }), { status: 200, headers: { 'content-type': 'application/json' } }))
    vi.stubGlobal('fetch', fetchMock)

    expect(await run('read_image', { path: 'a.png', question: 'How many dice?' }, vision()))
      .toBe('3 dice')
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('https://bench.test/v1/chat/completions')
    expect((init.headers as Record<string, string>).authorization).toBe('Bearer secret-key')
    const body = JSON.parse(String(init.body)) as {
      messages: readonly { content: readonly Record<string, unknown>[] }[]
    }
    expect(body.messages[0]?.content[1]).toEqual({
      type: 'image_url',
      image_url: { url: `data:image/png;base64,${Buffer.from(PNG).toString('base64')}` },
    })
  })

  it('caches repeated analysis of the same image and does not call the model twice', async () => {
    const { writeFile } = await import('node:fs/promises')
    await writeFile(join(root, 'a.png'), PNG)
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({
      choices: [{ message: { content: '3 dice' }, finish_reason: 'stop' }],
    }), { status: 200, headers: { 'content-type': 'application/json' } }))
    vi.stubGlobal('fetch', fetchMock)
    const tools = createBenchTools(root, { allowShell: false, vision: vision() })
    const tool = tools.find(definition => definition.name === 'read_image')
    if (tool === undefined) throw new Error('missing read_image')

    const first = await tool.execute({ path: 'a.png' }, { name: 'read_image', args: {} })
    const second = await tool.execute(
      { path: 'a.png', question: 'Count again?' },
      { name: 'read_image', args: {} },
    )
    const firstText = first.content[0]?.type === 'text' ? first.content[0].text : ''
    const secondText = second.content[0]?.type === 'text' ? second.content[0].text : ''
    expect(firstText).toBe('3 dice')
    expect(secondText).toContain('[cached]')
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('is only registered when vision wiring is provided', () => {
    const without = createBenchTools(root, { allowShell: false })
    expect(without.some(tool => tool.name === 'read_image')).toBe(false)
    const withVision = createBenchTools(root, { allowShell: false, vision: vision() })
    expect(withVision.some(tool => tool.name === 'read_image')).toBe(true)
  })
})

describe('bench download_image tool', () => {
  it('saves a top-level artifact with the requested name', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(PNG, { status: 200 })))

    const output = await run('download_image', { url: 'https://images.test/a.png', filename: 'chart' })
    expect(output).toContain('Downloaded image: chart.png')
    expect(await readFile(join(root, 'chart.png'))).toEqual(Buffer.from(PNG))
  })

  it('sanitizes traversal-like names and rejects non-images', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(PNG, { status: 200 })))
    const output = await run('download_image', { url: 'https://images.test/a.png', filename: '../../evil' })
    expect(output).toContain('Downloaded image: _.._evil.png')

    vi.stubGlobal('fetch', vi.fn(async () => new Response('<html>', { status: 200 })))
    await expect(run('download_image', { url: 'https://images.test/page' }))
      .rejects.toThrow(/unsupported image format/)
  })

  it('does not overwrite an existing file with different content', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(PNG, { status: 200 })))
    await run('download_image', { url: 'https://images.test/a.png', filename: 'chart' })

    const PNG2 = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 9, 8, 7])
    vi.stubGlobal('fetch', vi.fn(async () => new Response(PNG2, { status: 200 })))
    const output = await run('download_image', { url: 'https://images.test/b.png', filename: 'chart' })
    expect(output).toMatch(/Downloaded image: chart-[0-9a-f]{8}\.png/)
  })

  it('does not register read_image', () => {
    const names = createBenchTools(root, { allowShell: false }).map(tool => tool.name)
    expect(names).not.toContain('read_image')
    expect(names).toContain('download_image')
    expect(names).toContain('ocr')
  })
})
