/**
 * Image loading and input safety for the vision tool:
 * local-path confinement, URL checks, MIME sniffing, and byte limits.
 *
 * @module @coridis/tool-vision/image
 */

import { readFile, realpath, stat } from 'node:fs/promises'
import { isAbsolute, relative, resolve } from 'node:path'

/** Image formats accepted by every supported provider. */
export type ImageMimeType = 'image/png' | 'image/jpeg' | 'image/gif' | 'image/webp'

/** One loaded image, ready for base64 embedding. */
export interface LoadedImage {
  readonly mimeType: ImageMimeType
  readonly base64: string
  readonly bytes: number
  readonly source: string
}

/** Local file loading options. */
export interface LocalImageOptions {
  readonly root: string
  readonly allowOutsideRoot: boolean
  readonly maxBytes: number
}

/** Remote image loading options. */
export interface RemoteImageOptions {
  readonly maxBytes: number
  readonly allowPrivateHosts: boolean
  readonly maxRedirects?: number
  readonly timeoutMs?: number
  readonly signal?: AbortSignal
}

const MAX_REDIRECTS = 3

/** Read a local image, confined to `root` unless explicitly allowed. */
export async function loadLocalImage(
  path: string,
  options: LocalImageOptions,
): Promise<LoadedImage> {
  const root = resolve(options.root)
  const target = resolve(root, path)
  if (!options.allowOutsideRoot && !inside(root, target)) {
    throw new Error(`image path "${path}" is outside the workspace root`)
  }

  const actualRoot = await realpath(root).catch(() => root)
  let actual: string
  try {
    actual = await realpath(target)
  } catch (error) {
    throw new Error(`cannot resolve image path "${path}": ${describe(error)}`)
  }
  if (!options.allowOutsideRoot && !inside(actualRoot, actual)) {
    throw new Error(`image path "${path}" escapes the workspace root through a link`)
  }

  const info = await stat(actual)
  if (!info.isFile()) throw new Error(`image path "${path}" is not a regular file`)
  if (info.size > options.maxBytes) {
    throw new Error(`image "${path}" is ${formatBytes(info.size)}, above the ${formatBytes(options.maxBytes)} limit`)
  }

  return decode(await readFile(actual), path)
}

/** Download an http(s) image with redirect, SSRF, and size guards. */
export async function loadRemoteImage(
  raw: string,
  options: RemoteImageOptions,
): Promise<LoadedImage> {
  const maxRedirects = options.maxRedirects ?? MAX_REDIRECTS
  const deadline = withBudget(options.timeoutMs, options.signal)
  let url = assertFetchableUrl(raw, options.allowPrivateHosts)

  try {
    for (let hop = 0; ; hop++) {
      const response = await fetch(url, {
        redirect: 'manual',
        headers: {
          accept: 'image/png,image/jpeg,image/gif,image/webp',
          'user-agent': 'coridis/0.0.0',
        },
        ...(deadline.signal === undefined ? {} : { signal: deadline.signal }),
      })

      if (isRedirect(response.status)) {
        await discard(response)
        const location = response.headers.get('location')
        if (location === null) {
          throw new Error(`image redirect from ${url.href} has no Location header`)
        }
        if (hop >= maxRedirects) {
          throw new Error(`too many image redirects (maximum ${maxRedirects})`)
        }
        url = assertFetchableUrl(new URL(location, url).href, options.allowPrivateHosts)
        continue
      }

      if (!response.ok) {
        await discard(response)
        throw new Error(`image download failed (${response.status} ${response.statusText})`)
      }

      const declared = Number(response.headers.get('content-length'))
      if (Number.isFinite(declared) && declared > options.maxBytes) {
        await discard(response)
        throw new Error(`image is ${formatBytes(declared)}, above the ${formatBytes(options.maxBytes)} limit`)
      }

      return decode(await readBodyCapped(response, options.maxBytes), url.href)
    }
  } catch (error) {
    if (deadline.timedOut()) {
      const timeout = options.timeoutMs ?? 0
      throw new Error(`image download timed out after ${timeout}ms`)
    }
    throw error
  } finally {
    deadline.dispose()
  }
}

/** Validate one http(s) image URL, rejecting local/private hosts by default. */
export function assertFetchableUrl(raw: string, allowPrivateHosts: boolean): URL {
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    throw new Error(`"url" is not a valid URL: ${raw}`)
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error('image URL must use http or https')
  }
  if (!allowPrivateHosts && isBlockedHost(url.hostname)) {
    throw new Error(`refusing to fetch an image from a private or local address: ${url.hostname}`)
  }
  return url
}

/** Whether a hostname is localhost, private, link-local, or otherwise blocked. */
export function isBlockedHost(rawHost: string): boolean {
  const host = rawHost
    .toLowerCase()
    .replace(/^\[/, '')
    .replace(/\]$/, '')
    .replace(/\.$/, '')
  if (host === '' || host === 'localhost' || host.endsWith('.localhost')) return true
  if (host.endsWith('.internal') || host.endsWith('.local') || host.endsWith('.lan')) return true

  const ipv4 = parseIPv4(host)
  if (ipv4 !== undefined) return isPrivateIPv4(ipv4)
  if (host.includes(':')) return isPrivateIPv6(host)
  return false
}

/** Detect PNG/JPEG/GIF/WebP from magic bytes; never trust the extension. */
export function sniffImageMime(bytes: Uint8Array): ImageMimeType | undefined {
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'image/png'
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return 'image/jpeg'
  if (
    startsWith(bytes, [0x47, 0x49, 0x46, 0x38, 0x37, 0x61])
    || startsWith(bytes, [0x47, 0x49, 0x46, 0x38, 0x39, 0x61])
  ) return 'image/gif'
  if (
    startsWith(bytes, [0x52, 0x49, 0x46, 0x46])
    && startsWith(bytes, [0x57, 0x45, 0x42, 0x50], 8)
  ) return 'image/webp'
  return undefined
}

function decode(bytes: Uint8Array, source: string): LoadedImage {
  if (bytes.byteLength === 0) throw new Error('image is empty')
  const mimeType = sniffImageMime(bytes)
  if (mimeType === undefined) {
    throw new Error('unsupported image format; expected PNG, JPEG, GIF, or WebP')
  }
  return {
    mimeType,
    base64: Buffer.from(bytes).toString('base64'),
    bytes: bytes.byteLength,
    source,
  }
}

async function readBodyCapped(response: Response, maxBytes: number): Promise<Uint8Array> {
  const reader = response.body?.getReader()
  if (reader === undefined) {
    const bytes = new Uint8Array(await response.arrayBuffer())
    if (bytes.byteLength > maxBytes) {
      throw new Error(`image is ${formatBytes(bytes.byteLength)}, above the ${formatBytes(maxBytes)} limit`)
    }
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
        throw new Error(`image exceeds the ${formatBytes(maxBytes)} limit`)
      }
      chunks.push(value)
    }
  } finally {
    reader.releaseLock()
  }
  return concat(chunks, total)
}

function concat(chunks: readonly Uint8Array[], total: number): Uint8Array {
  const bytes = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  return bytes
}

function startsWith(bytes: Uint8Array, signature: readonly number[], offset = 0): boolean {
  if (bytes.byteLength < offset + signature.length) return false
  for (let index = 0; index < signature.length; index++) {
    if (bytes[offset + index] !== signature[index]) return false
  }
  return true
}

function parseIPv4(host: string): readonly number[] | undefined {
  const parts = host.split('.')
  if (parts.length !== 4) return undefined
  const numbers: number[] = []
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return undefined
    const value = Number(part)
    if (value > 255) return undefined
    numbers.push(value)
  }
  return numbers
}

function isPrivateIPv4(parts: readonly number[]): boolean {
  const first = parts[0]
  const second = parts[1]
  if (first === undefined || second === undefined) return false
  return first === 0
    || first === 10
    || first === 127
    || (first === 169 && second === 254)
    || (first === 172 && second >= 16 && second <= 31)
    || (first === 192 && second === 168)
    || (first === 100 && second >= 64 && second <= 127)
    || (first === 198 && (second === 18 || second === 19))
    || first >= 224
}

function isPrivateIPv6(host: string): boolean {
  const normalized = host.toLowerCase()
  if (normalized === '::' || normalized === '::1') return true
  if (normalized.startsWith('::ffff:')) {
    const tail = normalized.slice('::ffff:'.length)
    const ipv4 = parseIPv4(tail)
    return ipv4 === undefined ? true : isPrivateIPv4(ipv4)
  }
  const first = normalized.split(':')[0] ?? ''
  if (first.startsWith('fc') || first.startsWith('fd')) return true
  const hextet = Number.parseInt(first, 16)
  return Number.isFinite(hextet) && hextet >= 0xfe80 && hextet <= 0xfebf
}

function inside(root: string, target: string): boolean {
  const rel = relative(root, target)
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))
}

function isRedirect(status: number): boolean {
  return status === 301 || status === 302 || status === 303 || status === 307 || status === 308
}

async function discard(response: Response): Promise<void> {
  try {
    await response.body?.cancel()
  } catch {
    // Ignore cancellation failures; the caller is about to throw.
  }
}

interface Budget {
  readonly signal: AbortSignal | undefined
  timedOut(): boolean
  dispose(): void
}

function withBudget(timeoutMs: number | undefined, external: AbortSignal | undefined): Budget {
  if (timeoutMs === undefined) {
    return { signal: external, timedOut: () => false, dispose: () => {} }
  }
  const controller = new AbortController()
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    controller.abort()
  }, timeoutMs)
  timer.unref?.()

  const onAbort = (): void => controller.abort()
  if (external?.aborted === true) {
    controller.abort()
  } else {
    external?.addEventListener('abort', onAbort, { once: true })
  }

  return {
    signal: controller.signal,
    timedOut: () => timedOut,
    dispose: () => {
      clearTimeout(timer)
      external?.removeEventListener('abort', onAbort)
    },
  }
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KiB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MiB`
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
