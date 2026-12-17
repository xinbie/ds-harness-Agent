import { mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  assertFetchableUrl,
  isBlockedHost,
  loadLocalImage,
  loadRemoteImage,
  sniffImageMime,
} from '../src/image.ts'

const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4])
const JPEG = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3])
const GIF = new TextEncoder().encode('GIF89a1234')
const WEBP = Uint8Array.from([
  0x52, 0x49, 0x46, 0x46, 0x10, 0x00, 0x00, 0x00,
  0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x20,
])

let root: string
let outside: string

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'coridis-vision-root-'))
  outside = await mkdtemp(join(tmpdir(), 'coridis-vision-outside-'))
})

afterEach(async () => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  await rm(root, { recursive: true, force: true })
  await rm(outside, { recursive: true, force: true })
})

describe('image MIME sniffing', () => {
  it('recognizes the four supported formats by magic bytes', () => {
    expect(sniffImageMime(PNG)).toBe('image/png')
    expect(sniffImageMime(JPEG)).toBe('image/jpeg')
    expect(sniffImageMime(GIF)).toBe('image/gif')
    expect(sniffImageMime(WEBP)).toBe('image/webp')
  })

  it('rejects text, SVG, and truncated payloads', () => {
    expect(sniffImageMime(new TextEncoder().encode('<svg></svg>'))).toBeUndefined()
    expect(sniffImageMime(new TextEncoder().encode('hello'))).toBeUndefined()
    expect(sniffImageMime(PNG.slice(0, 4))).toBeUndefined()
  })
})

describe('local image loading', () => {
  it('reads a file inside the root and returns base64', async () => {
    await writeFile(join(root, 'a.png'), PNG)
    const loaded = await loadLocalImage('a.png', {
      root,
      allowOutsideRoot: false,
      maxBytes: 1_024,
    })
    expect(loaded).toMatchObject({
      mimeType: 'image/png',
      bytes: PNG.byteLength,
      base64: Buffer.from(PNG).toString('base64'),
    })
  })

  it('rejects absolute paths outside the root by default', async () => {
    await writeFile(join(outside, 'secret.png'), PNG)
    await expect(loadLocalImage(join(outside, 'secret.png'), {
      root,
      allowOutsideRoot: false,
      maxBytes: 1_024,
    })).rejects.toThrow(/outside the workspace root/)
  })

  it('rejects symlink escapes even when the path looks relative', async () => {
    await writeFile(join(outside, 'secret.png'), PNG)
    await symlink(join(outside, 'secret.png'), join(root, 'link.png'))
    await expect(loadLocalImage('link.png', {
      root,
      allowOutsideRoot: false,
      maxBytes: 1_024,
    })).rejects.toThrow(/escapes the workspace root/)
  })

  it('rejects oversized and non-image files', async () => {
    await writeFile(join(root, 'big.png'), PNG)
    await expect(loadLocalImage('big.png', {
      root,
      allowOutsideRoot: false,
      maxBytes: 4,
    })).rejects.toThrow(/above the/)

    await writeFile(join(root, 'fake.png'), 'not an image')
    await expect(loadLocalImage('fake.png', {
      root,
      allowOutsideRoot: false,
      maxBytes: 1_024,
    })).rejects.toThrow(/unsupported image format/)
  })

  it('allows outside paths only when explicitly enabled', async () => {
    await writeFile(join(outside, 'secret.png'), PNG)
    const loaded = await loadLocalImage(join(outside, 'secret.png'), {
      root,
      allowOutsideRoot: true,
      maxBytes: 1_024,
    })
    expect(loaded.mimeType).toBe('image/png')
  })
})

describe('image URL checks', () => {
  it('blocks localhost, private, link-local, and internal hosts', () => {
    const blocked = [
      'localhost',
      'app.localhost',
      '127.0.0.1',
      '0.0.0.0',
      '10.1.2.3',
      '172.16.0.1',
      '192.168.1.1',
      '169.254.169.254',
      '100.64.0.1',
      '[::1]',
      '[fc00::1]',
      '[fe80::1]',
      'metadata.google.internal',
      'printer.local',
    ]
    for (const host of blocked) expect(isBlockedHost(host), host).toBe(true)
    expect(isBlockedHost('example.com')).toBe(false)
    expect(isBlockedHost('8.8.8.8')).toBe(false)
  })

  it('validates protocol and private-address policy', () => {
    expect(() => assertFetchableUrl('http://127.0.0.1/a.png', false))
      .toThrow(/private or local/)
    expect(() => assertFetchableUrl('file:///etc/passwd', false))
      .toThrow(/http or https/)
    expect(() => assertFetchableUrl('not a url', false))
      .toThrow(/not a valid URL/)
    expect(assertFetchableUrl('https://example.com/a.png', false).hostname)
      .toBe('example.com')
    expect(assertFetchableUrl('http://127.0.0.1/a.png', true).hostname)
      .toBe('127.0.0.1')
  })
})

describe('remote image loading', () => {
  it('downloads and sniffs an image', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(PNG, {
      status: 200,
      headers: { 'content-type': 'image/png' },
    })))

    const loaded = await loadRemoteImage('https://images.test/a.png', {
      maxBytes: 1_024,
      allowPrivateHosts: false,
    })
    expect(loaded).toMatchObject({
      mimeType: 'image/png',
      bytes: PNG.byteLength,
    })
  })

  it('rechecks every redirect and refuses a private target', async () => {
    const fetchMock = vi.fn(async () => new Response(null, {
      status: 302,
      headers: { location: 'http://127.0.0.1/a.png' },
    }))
    vi.stubGlobal('fetch', fetchMock)

    await expect(loadRemoteImage('https://images.test/a.png', {
      maxBytes: 1_024,
      allowPrivateHosts: false,
    })).rejects.toThrow(/private or local/)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('rejects declared and streamed oversize bodies', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(PNG, {
      status: 200,
      headers: { 'content-length': String(PNG.byteLength) },
    })))
    await expect(loadRemoteImage('https://images.test/a.png', {
      maxBytes: 4,
      allowPrivateHosts: false,
    })).rejects.toThrow(/above the/)

    vi.stubGlobal('fetch', vi.fn(async () => new Response(PNG, { status: 200 })))
    await expect(loadRemoteImage('https://images.test/a.png', {
      maxBytes: 4,
      allowPrivateHosts: false,
    })).rejects.toThrow(/exceeds the/)
  })

  it('times out a stalled download', async () => {
    vi.stubGlobal('fetch', vi.fn((...args: Parameters<typeof fetch>) => {
      const init = args[1]
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new Error('aborted')))
      })
    }))

    await expect(loadRemoteImage('https://images.test/a.png', {
      maxBytes: 1_024,
      allowPrivateHosts: false,
      timeoutMs: 10,
    })).rejects.toThrow(/timed out after 10ms/)
  })

  it('rejects non-image bodies and HTTP failures', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('hello', { status: 200 })))
    await expect(loadRemoteImage('https://images.test/a.txt', {
      maxBytes: 1_024,
      allowPrivateHosts: false,
    })).rejects.toThrow(/unsupported image format/)

    vi.stubGlobal('fetch', vi.fn(async () => new Response('nope', { status: 404 })))
    await expect(loadRemoteImage('https://images.test/a.png', {
      maxBytes: 1_024,
      allowPrivateHosts: false,
    })).rejects.toThrow(/image download failed \(404/)
  })
})
