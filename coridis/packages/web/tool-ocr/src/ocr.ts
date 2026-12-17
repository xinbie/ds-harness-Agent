/**
 * Local OCR pipeline: path confinement, PDF/image detection, page parsing,
 * Poppler rendering, and Tesseract execution. No network and no model calls.
 *
 * @module @coridis/tool-ocr/ocr
 */

import { execFile } from 'node:child_process'
import { mkdtemp, open, realpath, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { isAbsolute, join, relative, resolve } from 'node:path'

/** Captured stdout/stderr from one command. */
export interface CommandResult {
  readonly stdout: string
  readonly stderr: string
}

/** Injectable command runner so tests never need the real binaries. */
export interface CommandRunner {
  run(file: string, args: readonly string[], timeoutMs: number): Promise<CommandResult>
}

/** Default runner: `execFile` without a shell, bounded output and timeout. */
export const defaultRunner: CommandRunner = {
  run(file, args, timeoutMs) {
    return new Promise((resolvePromise, reject) => {
      execFile(
        file,
        [...args],
        {
          timeout: timeoutMs,
          maxBuffer: 10 * 1024 * 1024,
          encoding: 'utf8',
        },
        (error, stdout, stderr) => {
          if (error !== null) {
            reject(commandError(file, error, stderr))
            return
          }
          resolvePromise({ stdout, stderr })
        },
      )
    })
  },
}

/** OCR settings resolved from plugin config. */
export interface OcrOptions {
  readonly root: string
  readonly allowOutsideRoot: boolean
  readonly lang: string
  readonly dpi: number
  readonly maxPages: number
  readonly maxBytes: number
  readonly maxOutputChars: number
  readonly timeoutMs: number
  readonly tesseractPath: string
  readonly pdftoppmPath: string
  readonly pdfinfoPath: string
  readonly pdftotextPath: string
  readonly pdfText: boolean
  readonly minTextChars: number
}

/** OCR one local image or PDF, optionally restricted to PDF pages. */
export async function ocrFile(
  path: string,
  pages: string | undefined,
  options: OcrOptions,
  runner: CommandRunner = defaultRunner,
): Promise<string> {
  const input = await resolveInput(path, options)
  const header = await readHeader(input.actual, 16)

  if (header.subarray(0, 5).toString('latin1') === '%PDF-') {
    return ocrPdf(path, input.actual, pages, options, runner)
  }
  if (pages !== undefined) {
    throw new Error('"pages" is only supported for PDF files')
  }
  if (!isSupportedImage(header)) {
    throw new Error('unsupported file type; expected PDF, PNG, JPEG, GIF, WebP, BMP, or TIFF')
  }

  const result = await runner.run(
    options.tesseractPath,
    [input.actual, 'stdout', '-l', options.lang, '--psm', '3'],
    options.timeoutMs,
  )
  const text = cleanText(result.stdout)
  const body = text === '' ? '(no text detected in image)' : text
  return cap(`# OCR: ${path}\n\n${body}`, options.maxOutputChars)
}

/** Parse a page spec such as `1-5,8,10-12` into an ordered, unique list. */
export function parsePages(spec: string, total: number, maxPages: number): readonly number[] {
  const selected = new Set<number>()
  const parts = spec.split(',')
  for (const raw of parts) {
    const part = raw.trim()
    if (part === '') throw new Error(`invalid "pages" value: ${spec}`)
    const match = /^(\d+)(?:\s*-\s*(\d+))?$/.exec(part)
    if (match === null) throw new Error(`invalid page range "${part}"`)
    const start = Number(match[1])
    const end = match[2] === undefined ? start : Number(match[2])
    if (start < 1 || end < start || end > total) {
      throw new Error(`page range "${part}" is outside 1-${total}`)
    }
    if (end - start + 1 > maxPages) {
      throw new Error(`page range "${part}" exceeds the ${maxPages}-page limit`)
    }
    for (let page = start; page <= end; page++) selected.add(page)
  }
  if (selected.size === 0) throw new Error('"pages" selected no pages')
  if (selected.size > maxPages) {
    throw new Error(`requested ${selected.size} pages, above the ${maxPages}-page limit`)
  }
  return [...selected].sort((left, right) => left - right)
}

/** Compress a sorted page list into ranges for the output header. */
export function formatPages(pages: readonly number[]): string {
  const ranges: string[] = []
  let start: number | undefined
  let previous: number | undefined
  for (const page of pages) {
    if (start === undefined) {
      start = page
      previous = page
      continue
    }
    if (previous !== undefined && page === previous + 1) {
      previous = page
      continue
    }
    ranges.push(start === previous ? String(start) : `${start}-${previous}`)
    start = page
    previous = page
  }
  if (start !== undefined) {
    ranges.push(start === previous ? String(start) : `${start}-${previous}`)
  }
  return ranges.join(',')
}

async function ocrPdf(
  path: string,
  actual: string,
  pages: string | undefined,
  options: OcrOptions,
  runner: CommandRunner,
): Promise<string> {
  const info = await runner.run(options.pdfinfoPath, [actual], options.timeoutMs)
  const total = parsePageCount(info.stdout)
  const selected = pages === undefined
    ? Array.from({ length: Math.min(total, options.maxPages) }, (_, index) => index + 1)
    : parsePages(pages, total, options.maxPages)
  if (selected.length === 0) throw new Error('no PDF pages selected')

  const directory = await mkdtemp(join(tmpdir(), 'coridis-ocr-'))
  const parts: string[] = []
  try {
    for (const page of selected) {
      if (options.pdfText) {
        const embedded = await readPdfText(runner, actual, page, options)
        if (embedded.length >= options.minTextChars) {
          parts.push(`[page ${page}]\n${embedded}`)
          continue
        }
      }

      const base = join(directory, `page-${page}`)
      await runner.run(
        options.pdftoppmPath,
        ['-png', '-r', String(options.dpi), '-f', String(page), '-l', String(page), '-singlefile', actual, base],
        options.timeoutMs,
      )
      const ocr = await runner.run(
        options.tesseractPath,
        [`${base}.png`, 'stdout', '-l', options.lang, '--psm', '3'],
        options.timeoutMs,
      )
      const text = cleanText(ocr.stdout)
      parts.push(`[page ${page}]\n${text === '' ? '(no text detected)' : text}`)
    }
  } finally {
    await rm(directory, { recursive: true, force: true })
  }

  const header = `# OCR: ${path} (PDF pages ${formatPages(selected)})`
  const note = pages === undefined && total > options.maxPages
    ? `\n\n[showing the first ${options.maxPages} of ${total} pages]`
    : ''
  return cap(`${header}\n\n${parts.join('\n\n')}${note}`, options.maxOutputChars)
}

function parsePageCount(stdout: string): number {
  const match = /^Pages:\s+(\d+)\s*$/m.exec(stdout)
  if (match === null) throw new Error('pdfinfo did not report a page count')
  const total = Number(match[1])
  if (!Number.isInteger(total) || total < 1) throw new Error('PDF has no readable pages')
  return total
}

/**
 * Extract one page's embedded text. Returns an empty string when the PDF has no
 * text layer or the extractor fails; the caller then falls back to OCR.
 */
async function readPdfText(
  runner: CommandRunner,
  actual: string,
  page: number,
  options: OcrOptions,
): Promise<string> {
  try {
    const result = await runner.run(
      options.pdftotextPath,
      ['-enc', 'UTF-8', '-f', String(page), '-l', String(page), actual, '-'],
      options.timeoutMs,
    )
    return cleanText(result.stdout)
  } catch {
    return ''
  }
}

interface ResolvedInput {
  readonly actual: string
  readonly size: number
}

async function resolveInput(path: string, options: OcrOptions): Promise<ResolvedInput> {
  if (path.trim() === '') throw new Error('"path" must be a non-empty string')
  const root = resolve(options.root)
  const target = resolve(root, path)
  if (!options.allowOutsideRoot && !inside(root, target)) {
    throw new Error(`path "${path}" is outside the workspace root`)
  }

  const actualRoot = await realpath(root).catch(() => root)
  let actual: string
  try {
    actual = await realpath(target)
  } catch (error) {
    throw new Error(`cannot resolve path "${path}": ${describe(error)}`)
  }
  if (!options.allowOutsideRoot && !inside(actualRoot, actual)) {
    throw new Error(`path "${path}" escapes the workspace root through a link`)
  }

  const info = await stat(actual)
  if (!info.isFile()) throw new Error(`"${path}" is not a regular file`)
  if (info.size > options.maxBytes) {
    throw new Error(`"${path}" is ${formatBytes(info.size)}, above the ${formatBytes(options.maxBytes)} limit`)
  }
  return { actual, size: info.size }
}

async function readHeader(path: string, length: number): Promise<Buffer> {
  const handle = await open(path, 'r')
  try {
    const buffer = Buffer.alloc(length)
    const { bytesRead } = await handle.read(buffer, 0, length, 0)
    return buffer.subarray(0, bytesRead)
  } finally {
    await handle.close()
  }
}

function isSupportedImage(bytes: Uint8Array): boolean {
  return startsWith(bytes, [0x89, 0x50, 0x4e, 0x47]) // PNG
    || startsWith(bytes, [0xff, 0xd8, 0xff]) // JPEG
    || startsWith(bytes, [0x47, 0x49, 0x46, 0x38]) // GIF8
    || (startsWith(bytes, [0x52, 0x49, 0x46, 0x46]) && startsWith(bytes, [0x57, 0x45, 0x42, 0x50], 8)) // WebP
    || startsWith(bytes, [0x42, 0x4d]) // BMP
    || startsWith(bytes, [0x49, 0x49, 0x2a, 0x00]) // TIFF little-endian
    || startsWith(bytes, [0x4d, 0x4d, 0x00, 0x2a]) // TIFF big-endian
}

function startsWith(bytes: Uint8Array, signature: readonly number[], offset = 0): boolean {
  if (bytes.byteLength < offset + signature.length) return false
  for (let index = 0; index < signature.length; index++) {
    if (bytes[offset + index] !== signature[index]) return false
  }
  return true
}

function cleanText(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    .replace(/\f/g, '\n')
    .split('\n')
    .map(line => line.replace(/[ \t]+$/g, ''))
    .join('\n')
    .trim()
}

function cap(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text
  return `${text.slice(0, maxChars)}\n\n[truncated at ${maxChars} characters]`
}

function inside(root: string, target: string): boolean {
  const rel = relative(root, target)
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))
}

function commandError(file: string, error: Error, stderr: string): Error {
  const code = (error as NodeJS.ErrnoException).code
  if (code === 'ENOENT') {
    const hint = file.includes('tesseract')
      ? 'install tesseract-ocr and the needed language packs'
      : 'install poppler-utils'
    return new Error(`${file} was not found; ${hint}`)
  }
  if (code === 'ETIMEDOUT') return new Error(`${file} timed out`)
  const detail = stderr.trim() || error.message
  return new Error(`${file} failed: ${detail}`)
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KiB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MiB`
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
