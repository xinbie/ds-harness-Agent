import { mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { formatPages, ocrFile, parsePages } from '../src/ocr.ts'
import type { CommandResult, CommandRunner, OcrOptions } from '../src/ocr.ts'

const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0])
const PDF = new TextEncoder().encode('%PDF-1.7\nfake body\n')

interface Call {
  readonly file: string
  readonly args: readonly string[]
}

function fakeRunner(
  handler: (call: Call) => CommandResult | Promise<CommandResult>,
): { runner: CommandRunner; calls: Call[] } {
  const calls: Call[] = []
  return {
    calls,
    runner: {
      async run(file, args) {
        const call = { file, args }
        calls.push(call)
        return handler(call)
      },
    },
  }
}

let root: string
let outside: string

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'coridis-ocr-root-'))
  outside = await mkdtemp(join(tmpdir(), 'coridis-ocr-outside-'))
})

afterEach(async () => {
  await rm(root, { recursive: true, force: true })
  await rm(outside, { recursive: true, force: true })
})

function options(overrides: Partial<OcrOptions> = {}): OcrOptions {
  return {
    root,
    allowOutsideRoot: false,
    lang: 'eng',
    dpi: 200,
    maxPages: 20,
    maxBytes: 1024 * 1024,
    maxOutputChars: 10_000,
    timeoutMs: 1_000,
    tesseractPath: 'tesseract',
    pdftoppmPath: 'pdftoppm',
    pdfinfoPath: 'pdfinfo',
    pdftotextPath: 'pdftotext',
    pdfText: true,
    minTextChars: 40,
    ...overrides,
  }
}

describe('page specs', () => {
  it('parses ranges, sorts, and de-duplicates', () => {
    expect(parsePages('1-3,5', 10, 20)).toEqual([1, 2, 3, 5])
    expect(parsePages('3,1-2', 10, 20)).toEqual([1, 2, 3])
    expect(parsePages('1,1,2', 10, 20)).toEqual([1, 2])
  })

  it('rejects invalid and oversized ranges', () => {
    expect(() => parsePages('', 10, 20)).toThrow(/invalid/)
    expect(() => parsePages('a', 10, 20)).toThrow(/invalid page range/)
    expect(() => parsePages('0', 10, 20)).toThrow(/outside 1-10/)
    expect(() => parsePages('3-1', 10, 20)).toThrow(/outside 1-10/)
    expect(() => parsePages('11', 10, 20)).toThrow(/outside 1-10/)
    expect(() => parsePages('1-4', 10, 3)).toThrow(/exceeds the 3-page limit/)
    expect(() => parsePages('1-2,4-5', 10, 3)).toThrow(/above the 3-page limit/)
  })

  it('formats contiguous pages as ranges', () => {
    expect(formatPages([1, 2, 3, 5, 7, 8])).toBe('1-3,5,7-8')
    expect(formatPages([4])).toBe('4')
  })
})

describe('image OCR', () => {
  it('runs tesseract with a confined path and returns cleaned text', async () => {
    await writeFile(join(root, 'a.png'), PNG)
    const { runner, calls } = fakeRunner(() => ({ stdout: ' Hello  \nWorld\f', stderr: '' }))

    const text = await ocrFile('a.png', undefined, options(), runner)
    expect(text).toBe('# OCR: a.png\n\nHello\nWorld')
    expect(calls).toHaveLength(1)
    expect(calls[0]?.file).toBe('tesseract')
    expect(calls[0]?.args).toEqual([
      join(root, 'a.png'),
      'stdout',
      '-l',
      'eng',
      '--psm',
      '3',
    ])
  })

  it('reports images with no detected text', async () => {
    await writeFile(join(root, 'a.png'), PNG)
    const { runner } = fakeRunner(() => ({ stdout: '  \f ', stderr: '' }))
    expect(await ocrFile('a.png', undefined, options(), runner))
      .toBe('# OCR: a.png\n\n(no text detected in image)')
  })

  it('rejects pages on images, unknown formats, and oversized files', async () => {
    await writeFile(join(root, 'a.png'), PNG)
    const { runner } = fakeRunner(() => ({ stdout: 'x', stderr: '' }))
    await expect(ocrFile('a.png', '1', options(), runner)).rejects.toThrow(/only supported for PDF/)

    await writeFile(join(root, 'a.txt'), 'plain text')
    await expect(ocrFile('a.txt', undefined, options(), runner))
      .rejects.toThrow(/unsupported file type/)

    await expect(ocrFile('a.png', undefined, options({ maxBytes: 4 }), runner))
      .rejects.toThrow(/above the/)
  })

  it('rejects outside paths and symlink escapes', async () => {
    await writeFile(join(outside, 'secret.png'), PNG)
    const { runner } = fakeRunner(() => ({ stdout: 'x', stderr: '' }))
    await expect(ocrFile(join(outside, 'secret.png'), undefined, options(), runner))
      .rejects.toThrow(/outside the workspace root/)

    await symlink(join(outside, 'secret.png'), join(root, 'link.png'))
    await expect(ocrFile('link.png', undefined, options(), runner))
      .rejects.toThrow(/escapes the workspace root/)
  })

  it('caps returned text', async () => {
    await writeFile(join(root, 'a.png'), PNG)
    const { runner } = fakeRunner(() => ({ stdout: 'a'.repeat(200), stderr: '' }))
    const text = await ocrFile('a.png', undefined, options({ maxOutputChars: 100 }), runner)
    expect(text.length).toBeGreaterThan(100)
    expect(text.endsWith('[truncated at 100 characters]')).toBe(true)
  })
})

describe('PDF OCR', () => {
  function pdfRunner(total = 5, embedded = ''): ReturnType<typeof fakeRunner> {
    return fakeRunner(call => {
      if (call.file === 'pdfinfo') {
        return { stdout: `Title: test\nPages: ${total}\n`, stderr: '' }
      }
      if (call.file === 'pdftotext') return { stdout: embedded, stderr: '' }
      if (call.file === 'pdftoppm') return { stdout: '', stderr: '' }
      const page = /page-(\d+)\.png$/.exec(call.args[0] ?? '')?.[1] ?? '?'
      return { stdout: `text ${page}`, stderr: '' }
    })
  }

  it('renders and OCRs only the requested pages', async () => {
    await writeFile(join(root, 'paper.pdf'), PDF)
    const { runner, calls } = pdfRunner(5)

    const text = await ocrFile('paper.pdf', '2,4-5', options(), runner)
    expect(text).toContain('# OCR: paper.pdf (PDF pages 2,4-5)')
    expect(text).toContain('[page 2]\ntext 2')
    expect(text).toContain('[page 4]\ntext 4')
    expect(text).toContain('[page 5]\ntext 5')
    expect(text).not.toContain('[page 1]')
    expect(text).not.toContain('[page 3]')

    const rendered = calls.filter(call => call.file === 'pdftoppm')
    expect(rendered).toHaveLength(3)
    expect(rendered[0]?.args).toContain('-f')
    expect(rendered[0]?.args).toContain('2')
  })

  it('uses the embedded PDF text layer before OCR', async () => {
    await writeFile(join(root, 'paper.pdf'), PDF)
    const embedded = 'Embedded paper text with enough characters.'
    const { runner, calls } = pdfRunner(2, embedded)

    const text = await ocrFile('paper.pdf', '1', options(), runner)
    expect(text).toContain(embedded)
    expect(calls.some(call => call.file === 'pdftoppm')).toBe(false)
    expect(calls.some(call => call.file === 'tesseract')).toBe(false)
  })

  it('falls back to OCR for scanned pages without a text layer', async () => {
    await writeFile(join(root, 'paper.pdf'), PDF)
    const { runner, calls } = pdfRunner(2, '')
    const text = await ocrFile('paper.pdf', '1', options(), runner)
    expect(text).toContain('[page 1]\ntext 1')
    expect(calls.some(call => call.file === 'pdftoppm')).toBe(true)
    expect(calls.some(call => call.file === 'tesseract')).toBe(true)
  })

  it('defaults to the first maxPages pages and notes the truncation', async () => {
    await writeFile(join(root, 'paper.pdf'), PDF)
    const { runner } = pdfRunner(10)
    const text = await ocrFile('paper.pdf', undefined, options({ maxPages: 3 }), runner)
    expect(text).toContain('(PDF pages 1-3)')
    expect(text).toContain('[showing the first 3 of 10 pages]')
  })

  it('rejects out-of-range and over-limit explicit pages before rendering', async () => {
    await writeFile(join(root, 'paper.pdf'), PDF)
    const { runner, calls } = pdfRunner(5)
    await expect(ocrFile('paper.pdf', '9', options(), runner))
      .rejects.toThrow(/outside 1-5/)
    expect(calls.filter(call => call.file === 'pdftoppm')).toHaveLength(0)

    await expect(ocrFile('paper.pdf', '1-3', options({ maxPages: 2 }), runner))
      .rejects.toThrow(/exceeds the 2-page limit/)
  })

  it('fails when pdfinfo reports no page count', async () => {
    await writeFile(join(root, 'paper.pdf'), PDF)
    const { runner } = fakeRunner(() => ({ stdout: 'Title: x\n', stderr: '' }))
    await expect(ocrFile('paper.pdf', undefined, options(), runner))
      .rejects.toThrow(/did not report a page count/)
  })
})
