/**
 * Prompt attachment preparation. The Runner's prompt may embed signed
 * attachment links: markdown images `![附件 1](url)` and file links
 * `[附件 2](url)`. We download them into `.hb-attachments/` inside the task
 * working directory, feed the model a usable local description, and keep the
 * trace copy free of signed links (attachment numbers only).
 *
 * @module @coridis/bench/attachments
 */

import { execFile } from 'node:child_process'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)

/** Caps for attachment handling. */
const DOWNLOAD_MAX_BYTES = 10 * 1024 * 1024
const INLINE_MAX_CHARS = 8_000
const INLINE_TOTAL_CHARS = 24_000

/** Options for attachment preparation. */
export interface AttachmentOptions {
  readonly cwd: string
  readonly timeoutMs: number
  readonly signal?: AbortSignal
}

/** Prepared prompt pair plus human-readable notes. */
export interface PreparedPrompt {
  /** Prompt handed to the model (attachment paths + inlined text). */
  readonly modelPrompt: string
  /** Prompt recorded in the trace (attachment numbers only). */
  readonly tracePrompt: string
  readonly notes: readonly string[]
}

interface Attachment {
  readonly number: number
  readonly label: string
  readonly url: string
  readonly image: boolean
}

const LINK_PATTERN = /(!?)\[([^\]]+)\]\((\s*)(https?:\/\/[^)\s"']+)(\s*)\)/g

/** Download attachments and build both prompt variants. */
export async function preparePrompt(
  raw: string,
  options: AttachmentOptions,
): Promise<PreparedPrompt> {
  const attachments = collect(raw)
  const notes: string[] = []
  const directory = join(options.cwd, '.hb-attachments')

  // Trace copy: signed links replaced by the attachment label only.
  let tracePrompt = raw
  for (const attachment of attachments) {
    tracePrompt = replaceLink(tracePrompt, attachment, `[${attachment.label}]`)
  }

  if (attachments.length === 0) {
    return { modelPrompt: raw, tracePrompt, notes }
  }

  await mkdir(directory, { recursive: true })
  const sections: string[] = []
  let inlineTotal = 0
  for (const attachment of attachments) {
    const saved = await downloadAttachment(attachment, options)
    if (saved === undefined) {
      notes.push(`附件 ${attachment.number} 下载失败，已跳过`)
      sections.push(`[${attachment.label}]（无法下载：${attachment.url} 已忽略）`)
      continue
    }
    sections.push(`[${attachment.label}]（已保存到 ${saved.path}）`)
    if (saved.inline !== undefined && inlineTotal < INLINE_TOTAL_CHARS) {
      const text = saved.inline.slice(0, INLINE_MAX_CHARS)
      inlineTotal += text.length
      sections.push(`内容如下：\n${text}`)
    } else if (saved.inline === undefined && !saved.isText) {
      sections.push('（图片或不可读文件；可用 ocr 提取文字）')
    }
  }

  const modelPrompt = `${raw}\n\n附件信息：\n${sections.join('\n')}`
  return { modelPrompt, tracePrompt, notes }
}

function collect(raw: string): readonly Attachment[] {
  const attachments: Attachment[] = []
  for (const match of raw.matchAll(LINK_PATTERN)) {
    const image = match[1] === '!'
    const label = (match[2] ?? '').trim() || `附件 ${attachments.length + 1}`
    const url = match[4]
    if (url === undefined || url === '') continue
    attachments.push({ number: attachments.length + 1, label, url, image })
  }
  return attachments
}

function replaceLink(raw: string, attachment: Attachment, replacement: string): string {
  const escaped = attachment.url.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const pattern = new RegExp(
    `!?\\[${escapeRegExp(attachment.label)}\\]\\(\\s*${escaped}\\s*\\)`,
    'g',
  )
  return raw.replace(pattern, replacement)
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

interface SavedAttachment {
  readonly path: string
  readonly isText: boolean
  readonly inline: string | undefined
}

async function downloadAttachment(
  attachment: Attachment,
  options: AttachmentOptions,
): Promise<SavedAttachment | undefined> {
  const controller = new AbortController()
  const timer = setTimeout(
    () => controller.abort(new Error('attachment download timed out')),
    Math.max(1_000, options.timeoutMs),
  )
  timer.unref?.()
  const onAbort = (): void => controller.abort()
  if (options.signal?.aborted === true) controller.abort()
  else options.signal?.addEventListener('abort', onAbort, { once: true })
  try {
    return await downloadAttachmentWithSignal(attachment, { ...options, signal: controller.signal })
  } catch {
    return undefined
  } finally {
    clearTimeout(timer)
    options.signal?.removeEventListener('abort', onAbort)
  }
}

async function downloadAttachmentWithSignal(
  attachment: Attachment,
  options: AttachmentOptions,
): Promise<SavedAttachment | undefined> {
  let url: URL
  try {
    url = new URL(attachment.url)
  } catch {
    return undefined
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return undefined
  if (isBlockedHost(url.hostname)) return undefined

  let response: Response | undefined
  for (let hop = 0; hop <= 5; hop++) {
    response = await fetch(url, {
      redirect: 'manual',
      headers: { accept: '*/*', 'user-agent': 'coridis-bench/0.0.0' },
      ...(options.signal === undefined ? {} : { signal: options.signal }),
    })
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location')
      await response.body?.cancel().catch(() => {})
      if (location === null) return undefined
      const next = new URL(location, url)
      if (next.protocol !== 'http:' && next.protocol !== 'https:') return undefined
      if (isBlockedHost(next.hostname)) return undefined
      url = next
      continue
    }
    break
  }
  if (response === undefined || !response.ok) {
    await response?.body?.cancel().catch(() => {})
    return undefined
  }

  const declared = Number(response.headers.get('content-length'))
  if (Number.isFinite(declared) && declared > DOWNLOAD_MAX_BYTES) {
    await response.body?.cancel().catch(() => {})
    return undefined
  }
  const bytes = await readBodyCapped(response, DOWNLOAD_MAX_BYTES)
  if (bytes.byteLength === 0) return undefined

  const { extension, isText } = classify(bytes)
  const path = `.hb-attachments/${attachment.number}.${extension}`
  await writeFile(join(options.cwd, path), bytes)

  let inline: string | undefined
  if (isText) {
    const text = Buffer.from(bytes).toString('utf8')
    inline = text.trim() === '' ? undefined : text
  } else if (extension === 'pdf') {
    inline = await pdfText(path)
  } else if (extension === 'png' || extension === 'jpg' || extension === 'jpeg' || extension === 'webp' || extension === 'tif' || extension === 'bmp' || extension === 'gif') {
    inline = undefined // Model can run `ocr` on the saved path.
  }
  return { path, isText, inline }
}

async function pdfText(path: string): Promise<string | undefined> {
  // pdftotext needs a file path; reuse the saved file.
  try {
    const { stdout } = await execFileAsync('pdftotext', ['-enc', 'UTF-8', '-f', '1', '-l', '5', path, '-'], {
      timeout: 60_000,
      maxBuffer: 8 * 1024 * 1024,
      encoding: 'utf8',
    })
    const text = stdout as string
    return text.trim() === '' ? undefined : text
  } catch {
    return undefined
  }
}

function classify(bytes: Uint8Array): { extension: string; isText: boolean } {
  if (bytes.byteLength >= 5 && Buffer.from(bytes.subarray(0, 5)).toString('latin1') === '%PDF-') {
    return { extension: 'pdf', isText: false }
  }
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47])) return { extension: 'png', isText: false }
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return { extension: 'jpg', isText: false }
  if (startsWith(bytes, [0x47, 0x49, 0x46, 0x38])) return { extension: 'gif', isText: false }
  if (startsWith(bytes, [0x52, 0x49, 0x46, 0x46]) && startsWith(bytes, [0x57, 0x45, 0x42, 0x50], 8)) return { extension: 'webp', isText: false }
  if (startsWith(bytes, [0x42, 0x4d])) return { extension: 'bmp', isText: false }
  if (startsWith(bytes, [0x49, 0x49, 0x2a, 0x00]) || startsWith(bytes, [0x4d, 0x4d, 0x00, 0x2a])) return { extension: 'tif', isText: false }
  if (bytes.includes(0)) return { extension: 'bin', isText: false }
  try {
    const sample = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    return { extension: 'txt', isText: sample !== '' }
  } catch {
    return { extension: 'bin', isText: false }
  }
}

async function readBodyCapped(response: Response, maxBytes: number): Promise<Uint8Array> {
  const reader = response.body?.getReader()
  if (reader === undefined) {
    const bytes = new Uint8Array(await response.arrayBuffer())
    if (bytes.byteLength > maxBytes) return new Uint8Array(0)
    return bytes
  }
  const chunks: Uint8Array[] = []
  let total = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      if (value === undefined) continue
      total += value.byteLength
      if (total > maxBytes) {
        try {
          await reader.cancel()
        } catch {
          // Limit error is reported by the caller.
        }
        return new Uint8Array(0)
      }
      chunks.push(value)
    }
  } finally {
    reader.releaseLock()
  }
  const out = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    out.set(chunk, offset)
    offset += chunk.byteLength
  }
  return out
}

function startsWith(bytes: Uint8Array, signature: readonly number[], offset = 0): boolean {
  if (bytes.byteLength < offset + signature.length) return false
  for (let index = 0; index < signature.length; index++) {
    if (bytes[offset + index] !== signature[index]) return false
  }
  return true
}

/** Block localhost/private targets; bench platform hosts stay allowed. */
export function isBlockedHost(rawHost: string): boolean {
  const host = rawHost.toLowerCase().replace(/^\[/, '').replace(/\]$/, '').replace(/\.$/, '')
  if (host === '' || host === 'localhost' || host.endsWith('.localhost')) return true
  if (host.endsWith('.internal') || host.endsWith('.local') || host.endsWith('.lan')) return true
  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host)
  if (v4 !== null) {
    const a = Number(v4[1])
    const b = Number(v4[2])
    return a === 0 || a === 10 || a === 127
      || (a === 169 && b === 254)
      || (a === 172 && b >= 16 && b <= 31)
      || (a === 192 && b === 168)
      || (a === 100 && b >= 64 && b <= 127)
      || a >= 224
  }
  if (host.includes(':')) {
    const normalized = host.toLowerCase()
    if (normalized === '::' || normalized === '::1') return true
    if (normalized.startsWith('fc') || normalized.startsWith('fd')) return true
    const first = Number.parseInt(normalized.split(':')[0] ?? '', 16)
    if (Number.isFinite(first) && first >= 0xfe80 && first <= 0xfebf) return true
  }
  return false
}
