/**
 * Bench-local tool set. Every tool is confined to the Runner-provided working
 * directory (the bench task sandbox) and never touches the rest of the host.
 *
 * @module @coridis/bench/tools
 */

import { execFile } from 'node:child_process'
import { mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises'
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path'
import type { ToolDefinition } from '@coridis/tools'
import { extractRelevant } from './extract.ts'
import { loadImage, saveImage } from './media.ts'
import type { LocalToolSelection } from './toolset.ts'
import { askBenchVision } from './vision.ts'

/** Error carrying a subprocess exit code plus captured streams. */
export class CommandError extends Error {
  readonly code: number | string | undefined
  readonly stdout: string
  readonly stderr: string

  constructor(code: number | string | undefined, stdout: string, stderr: string, message: string) {
    super(message)
    this.name = 'CommandError'
    this.code = code
    this.stdout = stdout
    this.stderr = stderr
  }
}

interface CommandResult {
  readonly stdout: string
  readonly stderr: string
}

/** Run one command through `execFile` (no shell), bounded output and timeout. */
function runCommand(
  file: string,
  args: readonly string[],
  options: { readonly timeout: number; readonly maxBuffer: number; readonly cwd?: string; readonly env?: NodeJS.ProcessEnv },
): Promise<CommandResult> {
  return new Promise((resolvePromise, reject) => {
    execFile(file, [...args], {
      timeout: options.timeout,
      maxBuffer: options.maxBuffer,
      encoding: 'utf8',
      ...(options.cwd === undefined ? {} : { cwd: options.cwd }),
      ...(options.env === undefined ? {} : { env: options.env }),
    }, (error, stdout, stderr) => {
      const out = typeof stdout === 'string' ? stdout : ''
      const err = typeof stderr === 'string' ? stderr : ''
      if (error !== null) {
        if (error instanceof CommandError) {
          reject(error)
          return
        }
        const code = (error as NodeJS.ErrnoException).code
        reject(new CommandError(code, out, err, describe(error)))
        return
      }
      resolvePromise({ stdout: out, stderr: err })
    })
  })
}

/** Shared caps for bench tools. */
const READ_MAX_CHARS = 100_000
const OCR_MAX_CHARS = 100_000
const SHELL_MAX_CHARS = 50_000
const LIST_MAX_ENTRIES = 500

/** Minimal shape of `ctx.web` used by the bench web tools. */
export interface BenchWebService {
  search(request: { readonly query: string; readonly maxResults?: number }): Promise<{
    readonly sources: readonly {
      readonly title: string
      readonly url: string
      readonly snippet?: string
      readonly summary?: string
    }[]
  }>
  fetch(request: { readonly url: string }): Promise<{
    readonly url: string
    readonly title?: string
    readonly text: string
  }>
}

/** Vision endpoint wiring for the bench `read_image` tool. */
export interface BenchVisionConfig {
  readonly baseUrl: string
  readonly key: string
  readonly timeoutMs: number
  readonly model?: string
  readonly fallbackModel?: string
  readonly maxBytes?: number
  /** Called before each vision model request (call-budget accounting). */
  readonly onRequest?: () => void
  /** Called after each vision model request finishes or fails. */
  readonly onDone?: () => void
}

/** Minimal fetch shape used by the bench fetch tool. */
export interface BenchFetchService {
  fetch(request: { readonly url: string }): Promise<{
    readonly url: string
    readonly title?: string
    readonly text: string
  }>
}

/** Which bench-owned web tools to register. */
export interface BenchWebTools {
  readonly service: BenchWebService
  readonly search: boolean
  readonly fetch: boolean
  /** Fallback extractor used when the primary fetch provider fails. */
  readonly fallback?: BenchFetchService
}

/** Options for the bench tool set. */
export interface BenchToolOptions {
  /** Register the bash-backed `shell` tool. Defaults to true. */
  readonly allowShell?: boolean
  /** Timeout for one shell command. Defaults to 60000 ms. */
  readonly shellTimeoutMs?: number
  /** Register bench-owned `web_search` / `web_fetch` with extraction + caching. */
  readonly web?: BenchWebTools
  /** Per-task local tool selection; omitted switches default to registered. */
  readonly local?: Partial<LocalToolSelection>
  /** Register tool-based `read_image` via the Runner-provided model endpoint. */
  readonly vision?: BenchVisionConfig
  /** Progress lines for stderr (Runner shows them on failure). */
  readonly debug?: (message: string) => void
}

/** Create the bench tool definitions, confined to `cwd`. */
export function createBenchTools(cwd: string, options: BenchToolOptions = {}): readonly ToolDefinition[] {
  const allowShell = options.allowShell ?? true
  const shellTimeoutMs = options.shellTimeoutMs ?? 60_000
  const local = options.local ?? {}
  const tools: ToolDefinition[] = []
  if (local.writeFile ?? true) tools.push(writeFileTool(cwd))
  if (local.readFile ?? true) tools.push(readFileTool(cwd))
  if (local.listFiles ?? true) tools.push(listFilesTool(cwd))
  if (local.ocr ?? true) tools.push(ocrTool(cwd))
  if (local.downloadImage ?? true) tools.push(downloadImageTool(cwd))
  if (options.vision !== undefined) tools.push(readImageTool(cwd, options.vision))
  if (options.web?.search === true) tools.push(webSearchTool(options.web.service))
  if (options.web?.fetch === true) {
    tools.push(webFetchTool(options.web.service, options.web.fallback))
  }
  if (allowShell && (local.shell ?? true)) tools.push(shellTool(cwd, shellTimeoutMs))
  return options.debug === undefined ? tools : tools.map(tool => instrument(tool, options.debug!))
}

/** Log tool starts/outcomes to stderr without changing results. */
function instrument(tool: ToolDefinition, debug: (message: string) => void): ToolDefinition {
  return {
    ...tool,
    async execute(args, execution) {
      const started = Date.now()
      debug(`tool ${tool.name} start`)
      try {
        const result = await tool.execute(args, execution)
        debug(`tool ${tool.name} done in ${Date.now() - started}ms`)
        return result
      } catch (error) {
        debug(`tool ${tool.name} failed in ${Date.now() - started}ms: ${describe(error)}`)
        throw error
      }
    },
  }
}

function writeFileTool(cwd: string): ToolDefinition {
  return {
    name: 'write_file',
    description: 'Write a UTF-8 text file inside the current working directory. Creates parent directories.',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'File path, relative to the current working directory.' },
        text: { type: 'string', description: 'File content as UTF-8 text.' },
      },
      required: ['path', 'text'],
      additionalProperties: false,
    },
    async execute(args) {
      const path = requireString(args, 'path')
      const text = requireText(args, 'text')
      const target = confine(cwd, path, 'write')
      await mkdir(dirname(target), { recursive: true })
      await writeFile(target, text, 'utf8')
      const rel = toRelative(cwd, target)
      return {
        content: [{ type: 'text', text: `已写入 ${rel}（${Buffer.byteLength(text, 'utf8')} 字节）` }],
      }
    },
  }
}

function readFileTool(cwd: string): ToolDefinition {
  return {
    name: 'read_file',
    description: 'Read a text file inside the current working directory. Binary files report their size instead.',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'File path, relative to the current working directory.' },
      },
      required: ['path'],
      additionalProperties: false,
    },
    async execute(args) {
      const path = requireString(args, 'path')
      const target = confine(cwd, path, 'read')
      const info = await stat(target)
      if (!info.isFile()) throw new Error(`"${path}" is not a regular file`)
      const bytes = await readFile(target)
      if (bytes.includes(0)) {
        return {
          content: [{
            type: 'text',
            text: `(binary file ${toRelative(cwd, target)}, ${info.size} bytes; use shell to inspect it)`,
          }],
        }
      }
      const text = Buffer.from(bytes).toString('utf8')
      return {
        content: [{
          type: 'text',
          text: cap(text, READ_MAX_CHARS),
        }],
      }
    },
  }
}

function listFilesTool(cwd: string): ToolDefinition {
  return {
    name: 'list_files',
    description: 'List files and directories in the current working directory.',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Directory to list. Defaults to the current working directory.' },
      },
      additionalProperties: false,
    },
    async execute(args) {
      const path = optionalString(args, 'path') ?? '.'
      const target = confine(cwd, path, 'list')
      const info = await stat(target)
      if (!info.isDirectory()) throw new Error(`"${path}" is not a directory`)
      const entries = await readdir(target, { withFileTypes: true })
      const lines = entries
        .sort((left, right) => left.name.localeCompare(right.name))
        .slice(0, LIST_MAX_ENTRIES)
        .map(entry => {
          if (entry.isDirectory()) return `${entry.name}/`
          if (entry.isSymbolicLink()) return `${entry.name} -> link`
          return entry.name
        })
      return {
        content: [{
          type: 'text',
          text: lines.length === 0 ? '(empty directory)' : lines.join('\n'),
        }],
      }
    },
  }
}

function ocrTool(cwd: string): ToolDefinition {
  return {
    name: 'ocr',
    description: 'Extract text from an image or PDF inside the current working directory. PDFs use their text layer first, then fall back to Tesseract OCR. Needs tesseract and poppler-utils installed.',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Image or PDF path, relative to the current working directory.' },
        pages: { type: 'string', description: 'PDF only: pages to extract, e.g. "1-5,8". Defaults to the first few pages.' },
        lang: { type: 'string', description: 'Tesseract language string. Defaults to "chi_sim+eng".' },
      },
      required: ['path'],
      additionalProperties: false,
    },
    async execute(args) {
      const path = requireString(args, 'path')
      const pages = optionalString(args, 'pages')
      const lang = optionalString(args, 'lang') ?? 'chi_sim+eng'
      if (!/^[A-Za-z0-9_+.-]+$/.test(lang)) throw new Error(`invalid "lang": ${lang}`)
      const target = confine(cwd, path, 'ocr')
      const head = await readFile(target).catch(() => Buffer.alloc(0))
      const isPdf = Buffer.from(head.subarray(0, 5)).toString('latin1') === '%PDF-'

      let text: string
      if (isPdf) {
        const args = ['-enc', 'UTF-8', ...(pages === undefined ? [] : ['-f', firstPage(pages), '-l', lastPage(pages)]), target, '-']
        try {
          const { stdout } = await runCommand('pdftotext', args, { timeout: 60_000, maxBuffer: 8 * 1024 * 1024 })
          text = stdout
          if (text.trim().length < 20) throw new Error('empty text layer')
        } catch {
          throw new Error('pdftotext failed; pdfinfo/pdftoppm/tesseract rendering is not supported by the bench ocr tool yet')
        }
      } else {
        try {
          const { stdout } = await runCommand('tesseract', [target, 'stdout', '-l', lang, '--psm', '3'], { timeout: 60_000, maxBuffer: 8 * 1024 * 1024 })
          text = stdout
        } catch (error) {
          throw new Error(`tesseract failed: ${describe(error)}`)
        }
      }
      return {
        content: [{ type: 'text', text: text.trim() === '' ? '(no text detected)' : cap(text, OCR_MAX_CHARS) }],
      }
    },
  }
}

function downloadImageTool(cwd: string): ToolDefinition {
  return {
    name: 'download_image',
    description: 'Download one http(s) image into the current working directory and return its local path. Use when the task asks for an image file as an artifact.',
    parameters: {
      type: 'object',
      properties: {
        url: { type: 'string', description: 'Absolute http(s) image URL.' },
        filename: { type: 'string', description: 'Optional top-level file name; the extension is corrected to the detected type.' },
      },
      required: ['url'],
      additionalProperties: false,
    },
    async execute(args, execution) {
      const url = requireString(args, 'url')
      const filename = optionalString(args, 'filename')
      const image = await loadImage({
        cwd,
        url,
        maxBytes: 10 * 1024 * 1024,
        timeoutMs: 30_000,
        ...(execution.signal === undefined ? {} : { signal: execution.signal }),
      })
      const saved = await saveImage(cwd, image, filename)
      return {
        content: [{
          type: 'text',
          text: [
            `Downloaded image: ${saved.path}`,
            `source: ${url}`,
            `type: ${saved.mimeType}`,
            `size: ${formatBytes(saved.bytes)}`,
            `sha256: ${saved.sha256}`,
          ].join('\n'),
        }],
      }
    },
  }
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KiB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MiB`
}

function readImageTool(cwd: string, vision: BenchVisionConfig): ToolDefinition {
  const cache = new Map<string, string>()
  return {
    name: 'read_image',
    description: 'Inspect one local image or http(s) image URL with the task model and return a text answer. Use for counting objects, reading charts, describing photos, and any image reasoning that OCR cannot do.',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Local image path, relative to the current working directory.' },
        url: { type: 'string', description: 'Absolute http(s) image URL.' },
        question: { type: 'string', description: 'What to ask about the image. Defaults to a full description plus visible text.' },
      },
      additionalProperties: false,
    },
    async execute(args, execution) {
      const path = optionalString(args, 'path')
      const url = optionalString(args, 'url')
      if ((path === undefined) === (url === undefined)) {
        throw new Error('pass exactly one of "path" or "url"')
      }
      const question = optionalString(args, 'question')
        ?? 'Describe this image in detail. Transcribe all visible text.'
      const key = path ?? url ?? ''
      const cached = cache.get(key)
      if (cached !== undefined) {
        return {
          content: [{
            type: 'text',
            text: `[cached] This image was already analyzed; use this answer and do not call read_image again:\n${cached}`,
          }],
        }
      }
      vision.onRequest?.()
      try {
        const image = await loadImage({
          cwd,
          maxBytes: vision.maxBytes ?? 5 * 1024 * 1024,
          timeoutMs: vision.timeoutMs,
          ...(path === undefined ? {} : { path }),
          ...(url === undefined ? {} : { url }),
          ...(execution.signal === undefined ? {} : { signal: execution.signal }),
        })
        const answer = await askBenchVision({
          baseUrl: vision.baseUrl,
          key: vision.key,
          question,
          image,
          timeoutMs: vision.timeoutMs,
          ...(vision.model === undefined ? {} : { model: vision.model }),
          ...(vision.fallbackModel === undefined ? {} : { fallbackModel: vision.fallbackModel }),
          ...(execution.signal === undefined ? {} : { signal: execution.signal }),
        })
        cache.set(key, answer)
        return { content: [{ type: 'text', text: answer }] }
      } finally {
        vision.onDone?.()
      }
    },
  }
}

function webSearchTool(service: BenchWebService): ToolDefinition {
  const cache = new Map<string, { readonly text: string; readonly urls: readonly string[] }>()
  return {
    name: 'web_search',
    description: 'Search the web and return up to three ranked sources with short excerpts. Repeating the same query returns a cached notice instead of the full results.',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Search query.' },
        max_results: { type: 'integer', minimum: 1, description: 'Maximum sources. Defaults to and is capped at 3.' },
      },
      required: ['query'],
      additionalProperties: false,
    },
    async execute(args) {
      const query = requireString(args, 'query')
      const requested = optionalPositiveInteger(args, 'max_results') ?? 3
      const key = query.toLowerCase().replace(/\s+/g, ' ').trim()
      const cached = cache.get(key)
      if (cached !== undefined) {
        return {
          content: [{
            type: 'text',
            text: [
              `[cached] Same query already searched: "${query}".`,
              'Top results (use the earlier excerpts; do not search again):',
              ...cached.urls.map(url => `- ${url}`),
            ].join('\n'),
          }],
        }
      }

      const result = await service.search({ query, maxResults: Math.min(requested, 3) })
      if (result.sources.length === 0) {
        return { content: [{ type: 'text', text: `No web results for "${query}".` }] }
      }
      const lines: string[] = []
      for (const [index, source] of result.sources.entries()) {
        const excerpt = (source.summary?.trim() ? source.summary : source.snippet ?? '').trim()
        lines.push(`${index + 1}. ${source.title || '(untitled)'}`, `   ${source.url}`)
        if (excerpt !== '') lines.push(`   ${cap(excerpt, 700)}`)
      }
      const text = lines.join('\n')
      cache.set(key, { text, urls: result.sources.map(source => source.url) })
      return { content: [{ type: 'text', text }] }
    },
  }
}

function webFetchTool(service: BenchFetchService, fallback?: BenchFetchService): ToolDefinition {
  const cache = new Map<string, { readonly text: string; readonly title: string | undefined }>()
  let fetches = 0
  return {
    name: 'web_fetch',
    description: 'Fetch an http(s) page and return only excerpts relevant to `focus` (or the beginning if omitted). Repeating the same URL returns a short cached excerpt.',
    parameters: {
      type: 'object',
      properties: {
        url: { type: 'string', description: 'Absolute http(s) URL.' },
        focus: { type: 'string', description: 'What you need from the page: key terms, names, numbers, or dates. Strongly recommended.' },
      },
      required: ['url'],
      additionalProperties: false,
    },
    async execute(args) {
      const raw = requireString(args, 'url')
      let url: URL
      try {
        url = new URL(raw)
      } catch {
        throw new Error(`"url" is not a valid URL: ${raw}`)
      }
      if (url.protocol !== 'http:' && url.protocol !== 'https:') {
        throw new Error('only http(s) URLs can be fetched')
      }
      url.hash = ''
      const focus = optionalString(args, 'focus')
      const key = url.href
      const cached = cache.get(key)
      if (cached !== undefined) {
        return {
          content: [{
            type: 'text',
            text: [
              `[cached] Already fetched ${url.href}${cached.title ? ` (${cached.title})` : ''}.`,
              'Key excerpt from the earlier fetch:',
              cap(cached.text, 600),
            ].join('\n'),
          }],
        }
      }

      if (fetches >= 2) {
        return {
          content: [{
            type: 'text',
            text: '[budget] Two page fetches already used for this task. Answer now with the evidence above; do not fetch again.',
          }],
        }
      }
      fetches += 1
      const result = await fetchWithFallback(service, fallback, url.href)
      const excerpt = extractRelevant(result.text, focus, 1_200)
      const header = result.title ? `# ${result.title}\n${result.url}\n\n` : `${result.url}\n\n`
      const text = `${header}${excerpt}`
      cache.set(key, { text: excerpt, title: result.title })
      return { content: [{ type: 'text', text }] }
    },
  }
}

async function fetchWithFallback(
  primary: BenchFetchService,
  fallback: BenchFetchService | undefined,
  url: string,
): Promise<{ url: string; title?: string; text: string }> {
  try {
    return await primary.fetch({ url })
  } catch (error) {
    if (fallback === undefined) throw error
    return fallback.fetch({ url })
  }
}

function optionalPositiveInteger(
  args: Readonly<Record<string, unknown>>,
  key: string,
): number | undefined {
  const value = args[key]
  if (value === undefined) return undefined
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1) {
    throw new Error(`"${key}" must be a positive integer`)
  }
  return value
}

function shellTool(cwd: string, timeoutMs: number): ToolDefinition {
  return {
    name: 'shell',
    description: 'Run one bash command inside the current working directory and return its output. Use for generating files (PDF, images, archives) that write_file cannot produce.',
    parameters: {
      type: 'object',
      properties: {
        command: { type: 'string', description: 'Bash command line to run.' },
      },
      required: ['command'],
      additionalProperties: false,
    },
    async execute(args) {
      const command = requireString(args, 'command')
      let stdout: string
      let stderr: string
      let exitCode: number
      try {
        const result = await runCommand('/bin/bash', ['-c', command], {
          cwd,
          timeout: timeoutMs,
          maxBuffer: 1024 * 1024,
          env: {
            PATH: process.env.PATH ?? '/usr/local/bin:/usr/bin:/bin',
            HOME: process.env.HOME ?? '',
            LANG: 'C.UTF-8',
          },
        })
        stdout = result.stdout
        stderr = result.stderr
        exitCode = 0
      } catch (error) {
        const exec = error instanceof CommandError ? error : undefined
        stdout = exec?.stdout ?? ''
        stderr = exec?.stderr ?? ''
        exitCode = typeof exec?.code === 'number' ? exec.code : 1
      }
      const parts = [
        `exit code: ${exitCode}`,
        ...(stdout.trim() === '' ? [] : [stdout.trimEnd()]),
        ...(stderr.trim() === '' ? [] : [`stderr:\n${stderr.trimEnd()}`]),
      ]
      return { content: [{ type: 'text', text: cap(parts.join('\n'), SHELL_MAX_CHARS) }] }
    },
  }
}

/** Resolve `path` inside `cwd` and reject escapes. */
function confine(cwd: string, path: string, action: string): string {
  const root = resolve(cwd)
  const target = resolve(root, path)
  const rel = relative(root, target)
  if (rel.startsWith('..') || isAbsolute(rel)) {
    throw new Error(`"${path}" escapes the working directory; ${action} refused`)
  }
  return target
}

function toRelative(cwd: string, target: string): string {
  return relative(resolve(cwd), target).split(sep).join('/')
}

function firstPage(pages: string): string {
  const first = /^\s*(\d+)/.exec(pages)?.[1]
  if (first === undefined) throw new Error(`invalid "pages": ${pages}`)
  return first
}

function lastPage(pages: string): string {
  const match = /(\d+)\s*$/.exec(pages)
  if (match?.[1] === undefined) throw new Error(`invalid "pages": ${pages}`)
  return match[1]
}

function requireString(
  args: Readonly<Record<string, unknown>>,
  key: string,
): string {
  const value = args[key]
  if (typeof value !== 'string' || value.trim() === '') {
    throw new Error(`"${key}" must be a non-empty string`)
  }
  return value.trim()
}

function requireText(
  args: Readonly<Record<string, unknown>>,
  key: string,
): string {
  const value = args[key]
  if (typeof value !== 'string') throw new Error(`"${key}" must be a string`)
  return value
}

function optionalString(
  args: Readonly<Record<string, unknown>>,
  key: string,
): string | undefined {
  const value = args[key]
  if (value === undefined) return undefined
  if (typeof value !== 'string' || value.trim() === '') {
    throw new Error(`"${key}" must be a non-empty string`)
  }
  return value.trim()
}

function cap(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text
  return `${text.slice(0, maxChars)}\n\n[truncated at ${maxChars} characters]`
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
