import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createBenchTools, CommandError } from '../src/tools.ts'

vi.mock('node:child_process', () => ({ execFile: vi.fn() }))

import { execFile } from 'node:child_process'

type Callback = (error: Error | null, stdout?: string, stderr?: string) => void
const mockExecFile = execFile as unknown as ReturnType<typeof vi.fn<(file: string, args: readonly string[], options: unknown, callback: Callback) => void>>

let root: string

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'coridis-bench-tools-'))
  mockExecFile.mockReset()
})

afterEach(async () => {
  vi.restoreAllMocks()
  await rm(root, { recursive: true, force: true })
})

function tools(): ReturnType<typeof createBenchTools> {
  return createBenchTools(root, { allowShell: true, shellTimeoutMs: 1_000 })
}

async function run(
  name: string,
  args: Readonly<Record<string, unknown>>,
): Promise<string> {
  const tool = tools().find(definition => definition.name === name)
  if (tool === undefined) throw new Error(`missing tool ${name}`)
  const result = await tool.execute(args, { name, args })
  const block = result.content[0]
  if (block?.type !== 'text') throw new Error('non-text tool result')
  return block.text
}

describe('bench write_file / read_file / list_files', () => {
  it('writes nested files and reads them back', async () => {
    await expect(run('write_file', { path: 'reports/a.txt', text: 'hello' }))
      .resolves.toContain('reports/a.txt')
    expect(await readFile(join(root, 'reports', 'a.txt'), 'utf8')).toBe('hello')
    expect(await run('read_file', { path: 'reports/a.txt' })).toBe('hello')
  })

  it('rejects paths escaping the working directory', async () => {
    await expect(run('write_file', { path: '../evil.txt', text: 'x' }))
      .rejects.toThrow(/escapes the working directory/)
    await expect(run('read_file', { path: '/etc/passwd' }))
      .rejects.toThrow(/escapes the working directory/)
  })

  it('lists entries and reports binary files', async () => {
    await writeFile(join(root, 'b.bin'), new Uint8Array([0, 1, 2]))
    await writeFile(join(root, 'a.txt'), 'text')
    const listing = await run('list_files', {})
    expect(listing).toBe('a.txt\nb.bin')
    const binary = await run('read_file', { path: 'b.bin' })
    expect(binary).toContain('binary file')
  })
})

describe('bench ocr', () => {
  it('runs tesseract for images', async () => {
    await writeFile(join(root, 'a.png'), Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0]))
    mockExecFile.mockImplementation((
      _file: string,
      _args: readonly string[],
      _options: unknown,
      callback: Callback,
    ) => callback(null, 'OCR TEXT', ''))
    expect(await run('ocr', { path: 'a.png', lang: 'eng' })).toBe('OCR TEXT')
    expect(mockExecFile).toHaveBeenCalledTimes(1)
    const call = mockExecFile.mock.calls[0] as unknown as [string, string[]]
    expect(call[1]).toEqual([join(root, 'a.png'), 'stdout', '-l', 'eng', '--psm', '3'])
  })

  it('uses pdftotext for PDFs and errors when the text layer is empty', async () => {
    await writeFile(join(root, 'a.pdf'), '%PDF-1.4\nx')
    mockExecFile.mockImplementation((
      _file: string,
      _args: readonly string[],
      _options: unknown,
      callback: Callback,
    ) => callback(null, '', ''))
    await expect(run('ocr', { path: 'a.pdf', pages: '1-2' }))
      .rejects.toThrow(/pdftotext failed/)
    const call = mockExecFile.mock.calls[0] as unknown as [string, string[]]
    expect(call[0]).toBe('pdftotext')
    expect(call[1]).toContain('-f')
  })
})

describe('bench shell', () => {
  it('returns combined output with the exit code', async () => {
    mockExecFile.mockImplementation((
      _file: string,
      _args: readonly string[],
      _options: unknown,
      callback: Callback,
    ) => {
      const error = new CommandError(2, 'partial', 'oops', 'failed')
      callback(error)
    })
    const output = await run('shell', { command: 'false' })
    expect(output).toContain('exit code: 2')
    expect(output).toContain('partial')
    expect(output).toContain('oops')
  })
})
