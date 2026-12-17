import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SystemPromptService } from '@coridis/system-prompt'
import { ToolsService } from '@coridis/tools'
import type { ToolExecutionResult } from '@coridis/tools'
import * as toolVision from '../src/index.ts'
import type { Config } from '../src/index.ts'
import { defaultArtifactDir } from '../src/download.ts'

const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4])
const PNG2 = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 9, 8, 7, 6])

let root: string
let artifacts: string
let ctx: Context

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'coridis-download-root-'))
  artifacts = await mkdtemp(join(tmpdir(), 'coridis-download-artifacts-'))
  ctx = new Context()
  await ctx.plugin(SystemPromptService)
  await ctx.plugin(ToolsService)
})

afterEach(async () => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  await rm(root, { recursive: true, force: true })
  await rm(artifacts, { recursive: true, force: true })
})

async function mount(config: Config = {}): Promise<void> {
  await ctx.plugin(toolVision, {
    provider: 'openai',
    baseURL: 'https://vision.test/v1',
    model: 'vision-test',
    apiKeyEnv: 'TEST_VISION_KEY',
    root,
    artifactDir: artifacts,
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

function imageResponse(bytes: Uint8Array): Response {
  return new Response(bytes, {
    status: 200,
    headers: { 'content-type': 'image/png' },
  })
}

describe('download_image tool', () => {
  it('downloads, saves, and returns an absolute path', async () => {
    const fetchMock = vi.fn(async () => imageResponse(PNG))
    vi.stubGlobal('fetch', fetchMock)
    await mount()

    const result = await run('download_image', { url: 'https://images.test/avatar.png' })
    expect(result.isError).toBe(false)
    const output = text(result)
    const match = /^Downloaded image: (.+)$/m.exec(output)
    if (match?.[1] === undefined) throw new Error('missing path in output')
    const path = match[1]
    expect(path.startsWith(artifacts)).toBe(true)
    expect(await readFile(path)).toEqual(Buffer.from(PNG))
    expect(output).toContain('https://images.test/avatar.png')
    expect(output).toContain('image/png')
    expect(output).toContain('sha256:')
  })

  it('deduplicates default names and honors a safe filename', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => imageResponse(PNG)))
    await mount()

    const first = text(await run('download_image', { url: 'https://images.test/a.png' }))
    const second = text(await run('download_image', { url: 'https://images.test/b.png' }))
    expect(first.split('\n')[0]).toBe(second.split('\n')[0])

    const named = text(await run('download_image', {
      url: 'https://images.test/a.png',
      filename: 'avatar',
    }))
    const namedPath = /^Downloaded image: (.+)$/m.exec(named)?.[1]
    expect(namedPath === undefined ? '' : basename(namedPath)).toBe('avatar.png')
  })

  it('does not overwrite a named file with different content', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => imageResponse(PNG)))
    await mount()
    await run('download_image', { url: 'https://images.test/a.png', filename: 'avatar' })

    vi.stubGlobal('fetch', vi.fn(async () => imageResponse(PNG2)))
    const second = text(await run('download_image', {
      url: 'https://images.test/b.png',
      filename: 'avatar',
    }))
    const path = /^Downloaded image: (.+)$/m.exec(second)?.[1]
    expect(path === undefined ? '' : basename(path)).toMatch(/^avatar-[0-9a-f]{8}\.png$/)
    const names = await readdir(artifacts)
    expect(names).toHaveLength(2)
  })

  it('sanitizes traversal-like filenames', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => imageResponse(PNG)))
    await mount()
    const output = text(await run('download_image', {
      url: 'https://images.test/a.png',
      filename: '../../evil',
    }))
    const path = /^Downloaded image: (.+)$/m.exec(output)?.[1]
    if (path === undefined) throw new Error('missing path')
    expect(path.startsWith(artifacts)).toBe(true)
    expect(basename(path)).toBe('_.._evil.png')
  })

  it('rejects non-image bodies and private hosts', async () => {
    const fetchMock = vi.fn(async () => new Response('<html>not an image</html>', { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    await mount()
    const html = await run('download_image', { url: 'https://images.test/page' })
    expect(html.isError).toBe(true)
    expect(text(html)).toContain('unsupported image format')

    fetchMock.mockClear()
    const privateUrl = await run('download_image', { url: 'http://127.0.0.1/a.png' })
    expect(privateUrl.isError).toBe(true)
    expect(text(privateUrl)).toContain('private or local')
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('can be disabled independently of read_image', async () => {
    await mount({ download: false })
    expect(ctx.tools.get('download_image')).toBeUndefined()
    expect(ctx.tools.get('read_image')).toBeDefined()
  })

  it('rejects URL input when disabled', async () => {
    await mount({ allowUrl: false })
    const result = await run('download_image', { url: 'https://images.test/a.png' })
    expect(result.isError).toBe(true)
    expect(text(result)).toContain('URL input is disabled')
  })

  it('resolves the default artifact directory from the environment', () => {
    expect(defaultArtifactDir({ CORIDIS_DATA_DIR: '/repo/.dsh' }, '/work'))
      .toBe('/repo/.dsh/artifacts')
    expect(defaultArtifactDir({}, '/work'))
      .toBe('/work/.coridis-home/artifacts')
  })
})
