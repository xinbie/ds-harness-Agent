/**
 * Bench media helpers: load an image from a confined local path or an http(s)
 * URL, sniff its type from magic bytes, and save downloaded images as
 * top-level task artifacts.
 *
 * @module @coridis/bench/media
 */

import { createHash } from 'node:crypto'
import { readFile, stat, writeFile } from 'node:fs/promises'
import { isAbsolute, relative, resolve, sep } from 'node:path'
import { isBlockedHost } from './attachments.ts'

/** Image formats accepted by the bench vision/download tools. */
export type ImageMimeType = 'image/png' | 'image/jpeg' | 'image/gif' | 'image/webp'

/** One loaded image, ready for a data URL or disk write. */
export interface LoadedImage {
  readonly mimeType: ImageMimeType
  readonly base64: string
  readonly bytes: number
  readonly source: string
}

/** Input selectors accepted by the image tools. */
export interface ImageInput {
  readonly path?: string
  readonly url?: string
  readonly cwd: string
  readonly maxBytes: number
  readonly timeoutMs: number
  readonly signal?: AbortSignal
}

const EXTENSIONS: Readonly<Record<ImageMimeType, string>> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
}

/** Load exactly one local or remote image. */
export async function loadImage(input: ImageInput): Promise<LoadedImage> {
  if ((input.path === undefined) === (input.url === undefined)) {
    throw new Error('pass exactly one of "path" or "url"')
  }
  if (input.path !== undefined) return loadLocal(input)
  return loadRemote(input)
}

/** Save an image as a single-segment file in the task working directory. */
export async function saveImage(
  cwd: string,
  image: LoadedImage,
  filename: string | undefined,
): Promise<{ path: string; bytes: number; mimeType: ImageMimeType; sha256: string }> {
  const bytes = Buffer.from(image.base64, 'base64')
  const sha256 = createHash('sha256').update(bytes).digest('hex')
  const extension = EXTENSIONS[image.mimeType]
  const name = filename === undefined
    ? `${sha256.slice(0, 16)}.${extension}`
    : sanitizeName(filename, extension)
  let target = resolve(cwd, name)
  if (!inside(cwd, target)) throw new Error(`filename "${filename}" escapes the working directory`)

  if (await exists(target)) {
    const existing = await readFile(target).catch(() => undefined)
    const same = existing !== undefined
      && createHash('sha256').update(existing).digest('hex') === sha256
    if (!same) target = resolve(cwd, `${stripExtension(name)}-${sha256.slice(0, 8)}.${extension}`)
  }
  if (!(await exists(target))) await writeFile(target, bytes)
  return {
    path: relative(resolve(cwd), target).split(sep).join('/'),
    bytes: bytes.byteLength,
    mimeType: image.mimeType,
    sha256,
  }
}

/** Sniff PNG/JPEG/GIF/WebP from magic bytes. */
export function sniffImageMime(bytes: Uint8Array): ImageMimeType | undefined {
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47])) return 'image/png'
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return 'image/jpeg'
  if (startsWith(bytes, [0x47, 0x49, 0x46, 0x38])) return 'image/gif'
  if (startsWith(bytes, [0x52, 0x49, 0x46, 0x46]) && startsWith(bytes, [0x57, 0x45, 0x42, 0x50], 8)) {
    return 'image/webp'
  }
  return undefined
}

async function loadLocal(input: ImageInput): Promise<LoadedImage> {
  const path = input.path!
  const root = resolve(input.cwd)
  const target = resolve(root, path)
  if (!inside(root, target)) throw new Error(`image path "${path}" is outside the working directory`)
  const info = await stat(target)
  if (!info.isFile()) throw new Error(`image path "${path}" is not a regular file`)
  if (info.size > input.maxBytes) throw new Error(`image is ${info.size} bytes, above the ${input.maxBytes}-byte limit`)
  return decode(await readFile(target), path)
}

async function loadRemote(input: ImageInput): Promise<LoadedImage> {
  let url: URL
  try {
    url = new URL(input.url!)
  } catch {
    throw new Error(`"url" is not a valid URL: ${input.url}`)
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error('image URL must use http or https')
  }
  if (isBlockedHost(url.hostname)) {
    throw new Error(`refusing to fetch an image from a private or local address: ${url.hostname}`)
  }

  const deadline = withDeadline(input.timeoutMs, input.signal)
  try {
    for (let hop = 0; hop <= 3; hop++) {
      const response = await fetch(url, {
        redirect: 'manual',
        headers: { accept: 'image/png,image/jpeg,image/gif,image/webp', 'user-agent': 'coridis-bench/0.0.0' },
        signal: deadline.signal,
      })
      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get('location')
        await response.body?.cancel().catch(() => {})
        if (location === null) throw new Error(`image redirect from ${url.href} has no Location`)
        const next = new URL(location, url)
        if (next.protocol !== 'http:' && next.protocol !== 'https:') throw new Error('image redirect left http(s)')
        if (isBlockedHost(next.hostname)) throw new Error(`refusing image redirect to ${next.hostname}`)
        url = next
        continue
      }
      if (!response.ok) {
        await response.body?.cancel().catch(() => {})
        throw new Error(`image download failed (${response.status} ${response.statusText})`)
      }
      const declared = Number(response.headers.get('content-length'))
      if (Number.isFinite(declared) && declared > input.maxBytes) {
        await response.body?.cancel().catch(() => {})
        throw new Error(`image is ${declared} bytes, above the ${input.maxBytes}-byte limit`)
      }
      return decode(await readBodyCapped(response, input.maxBytes), url.href)
    }
    throw new Error('too many image redirects')
  } catch (error) {
    if (input.signal?.aborted === true) throw new Error('image request aborted')
    if (deadline.timedOut()) throw new Error(`image request timed out after ${input.timeoutMs}ms`)
    throw error
  } finally {
    deadline.dispose()
  }
}

function decode(bytes: Uint8Array, source: string): LoadedImage {
  if (bytes.byteLength === 0) throw new Error('image is empty')
  const mimeType = sniffImageMime(bytes)
  if (mimeType === undefined) {
    throw new Error('unsupported image format; expected PNG, JPEG, GIF, or WebP')
  }
  return { mimeType, base64: Buffer.from(bytes).toString('base64'), bytes: bytes.byteLength, source }
}

async function readBodyCapped(response: Response, maxBytes: number): Promise<Uint8Array> {
  const reader = response.body?.getReader()
  if (reader === undefined) {
    const bytes = new Uint8Array(await response.arrayBuffer())
    if (bytes.byteLength > maxBytes) throw new Error(`image exceeds the ${maxBytes}-byte limit`)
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
          // The limit error below is the useful one.
        }
        throw new Error(`image exceeds the ${maxBytes}-byte limit`)
      }
      chunks.push(value)
    }
  } finally {
    reader.releaseLock()
  }
  const bytes = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  return bytes
}

interface Deadline {
  readonly signal: AbortSignal
  timedOut(): boolean
  dispose(): void
}

function withDeadline(timeoutMs: number, external: AbortSignal | undefined): Deadline {
  const controller = new AbortController()
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    controller.abort()
  }, timeoutMs)
  timer.unref?.()
  const onAbort = (): void => controller.abort()
  if (external?.aborted === true) controller.abort()
  else external?.addEventListener('abort', onAbort, { once: true })
  return {
    signal: controller.signal,
    timedOut: () => timedOut,
    dispose: () => {
      clearTimeout(timer)
      external?.removeEventListener('abort', onAbort)
    },
  }
}

function sanitizeName(raw: string, extension: string): string {
  const cleaned = raw
    .trim()
    .replace(/[\\/:*?"<>|\x00-\x1f]/g, '_')
    .replace(/^\.+/, '')
    .slice(0, 80)
  const base = cleaned === '' ? 'image' : cleaned
  const current = /\.([A-Za-z0-9]{1,5})$/.exec(base)?.[1]?.toLowerCase()
  if (current === extension || (extension === 'jpg' && current === 'jpeg')) return base
  return `${base}.${extension}`
}

function stripExtension(name: string): string {
  return name.replace(/\.[^.]+$/, '')
}

function startsWith(bytes: Uint8Array, signature: readonly number[], offset = 0): boolean {
  if (bytes.byteLength < offset + signature.length) return false
  for (let index = 0; index < signature.length; index++) {
    if (bytes[offset + index] !== signature[index]) return false
  }
  return true
}

function inside(root: string, target: string): boolean {
  const rel = relative(resolve(root), target)
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))
}

async function exists(path: string): Promise<boolean> {
  try {
    await readFile(path)
    return true
  } catch {
    return false
  }
}
