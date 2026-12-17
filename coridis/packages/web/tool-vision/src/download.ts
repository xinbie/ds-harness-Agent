/**
 * Save a downloaded image to the local artifact directory and return its
 * identity. Content-addressed by default; named files deduplicate by hash.
 *
 * @module @coridis/tool-vision/download
 */

import { createHash } from 'node:crypto'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import type { LoadedImage } from './image.ts'

const EXTENSIONS: Readonly<Record<string, string>> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
}

/** One image written to disk. */
export interface SavedImage {
  readonly path: string
  readonly bytes: number
  readonly mimeType: string
  readonly sha256: string
}

/** Options for writing one image. */
export interface SaveImageOptions {
  readonly directory: string
  readonly filename?: string
}

/**
 * Default artifact directory: `$CORIDIS_DATA_DIR/artifacts` (the `dsh`
 * launcher points `CORIDIS_DATA_DIR` at `<repo>/.dsh`), falling back to
 * `<cwd>/.coridis-home/artifacts`.
 */
export function defaultArtifactDir(
  env: NodeJS.ProcessEnv = process.env,
  cwd = process.cwd(),
): string {
  const dataDir = env.CORIDIS_DATA_DIR
  return dataDir !== undefined && dataDir !== ''
    ? join(resolve(dataDir), 'artifacts')
    : join(cwd, '.coridis-home', 'artifacts')
}

/** Write one loaded image and return the final absolute path. */
export async function saveImage(
  image: LoadedImage,
  options: SaveImageOptions,
): Promise<SavedImage> {
  const bytes = Buffer.from(image.base64, 'base64')
  const sha256 = createHash('sha256').update(bytes).digest('hex')
  const extension = EXTENSIONS[image.mimeType]
  if (extension === undefined) {
    throw new Error(`unsupported image type for saving: ${image.mimeType}`)
  }

  const directory = resolve(options.directory)
  await mkdir(directory, { recursive: true })

  const name = options.filename === undefined
    ? `${sha256.slice(0, 16)}.${extension}`
    : sanitizeFilename(options.filename, extension, sha256.slice(0, 16))
  let target = join(directory, name)

  if (await exists(target)) {
    const existing = await readFile(target).catch(() => undefined)
    const existingHash = existing === undefined
      ? undefined
      : createHash('sha256').update(existing).digest('hex')
    if (existingHash !== sha256) {
      target = join(directory, `${stripExtension(name)}-${sha256.slice(0, 8)}.${extension}`)
    }
  }

  if (!(await exists(target))) {
    const temporary = `${target}.tmp-${process.pid}-${Date.now()}`
    await writeFile(temporary, bytes)
    await rename(temporary, target)
  }

  return {
    path: target,
    bytes: bytes.byteLength,
    mimeType: image.mimeType,
    sha256,
  }
}

function sanitizeFilename(raw: string, extension: string, fallback: string): string {
  const cleaned = raw
    .trim()
    .replace(/[\\/:*?"<>|\x00-\x1f]/g, '_')
    .replace(/^\.+/, '')
    .slice(0, 80)
  const base = cleaned === '' ? fallback : cleaned
  const current = /\.([A-Za-z0-9]{1,5})$/.exec(base)?.[1]?.toLowerCase()
  if (current === extension || (extension === 'jpg' && current === 'jpeg')) return base
  return `${base}.${extension}`
}

function stripExtension(name: string): string {
  return name.replace(/\.[^.]+$/, '')
}

async function exists(path: string): Promise<boolean> {
  try {
    await readFile(path)
    return true
  } catch {
    return false
  }
}
