import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { preparePrompt } from '../src/attachments.ts'

const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3])

let root: string

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'coridis-bench-att-'))
})

afterEach(async () => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  await rm(root, { recursive: true, force: true })
})

function options(): { cwd: string; timeoutMs: number } {
  return { cwd: root, timeoutMs: 5_000 }
}

describe('attachment preparation', () => {
  it('downloads images and text, strips signed links from the trace prompt', async () => {
    const fetchMock = vi.fn(async (input: string | URL | Request) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      if (url.endsWith('1.png')) return new Response(PNG, { status: 200 })
      if (url.endsWith('2.csv')) return new Response('a,b\n1,2\n', { status: 200 })
      return new Response('not found', { status: 404 })
    })
    vi.stubGlobal('fetch', fetchMock)

    const prompt = '核对发票。\n![附件 1](https://files.test/1.png)\n[附件 2](https://files.test/2.csv)\n'
    const prepared = await preparePrompt(prompt, options())

    expect(prepared.tracePrompt).not.toContain('https://')
    expect(prepared.tracePrompt).toContain('[附件 1]')
    expect(prepared.tracePrompt).toContain('[附件 2]')

    expect(prepared.modelPrompt).toContain('.hb-attachments/1.png')
    expect(prepared.modelPrompt).toContain('.hb-attachments/2.txt')
    expect(prepared.modelPrompt).toContain('a,b\n1,2')

    expect(await readFile(join(root, '.hb-attachments', '1.png'))).toEqual(Buffer.from(PNG))
    expect((await readFile(join(root, '.hb-attachments', '2.txt'), 'utf8')).trim()).toBe('a,b\n1,2')
  })

  it('notes failures and skips blocked hosts without downloading', async () => {
    const fetchMock = vi.fn(async (input: string | URL | Request) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      return new Response('x', { status: url.endsWith('missing.txt') ? 404 : 200 })
    })
    vi.stubGlobal('fetch', fetchMock)

    const prompt = '[附件 1](http://127.0.0.1/a.txt) 和 [附件 2](https://files.test/missing.txt)'
    const prepared = await preparePrompt(prompt, options())

    expect(prepared.notes.join('\n')).toContain('附件 1 下载失败')
    expect(prepared.notes.join('\n')).toContain('附件 2 下载失败')
    expect(fetchMock).toHaveBeenCalledTimes(1) // only the public URL was attempted
    expect(prepared.tracePrompt).not.toContain('http://')
  })

  it('passes prompts without attachments through unchanged', async () => {
    const prompt = '求 19 与 23 的和。'
    const prepared = await preparePrompt(prompt, options())
    expect(prepared.modelPrompt).toBe(prompt)
    expect(prepared.tracePrompt).toBe(prompt)
    expect(prepared.notes).toEqual([])
  })
})
