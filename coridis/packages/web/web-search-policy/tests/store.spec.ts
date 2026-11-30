import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  defaultStorePath,
  loadPolicyFile,
  savePolicyFile,
  STORE_VERSION,
} from '../src/store.ts'
import { emptyStats } from '../src/engine.ts'

let root: string | undefined

afterEach(async () => {
  if (root !== undefined) await rm(root, { recursive: true, force: true })
  root = undefined
})

async function directory(): Promise<string> {
  root ??= await mkdtemp(join(tmpdir(), 'coridis-policy-'))
  return root
}

describe('policy store', () => {
  it('round-trips aggregates through the memory file', async () => {
    const dir = await directory()
    const file = join(dir, '.dsh', 'search-policy.json')
    const stats = { ...emptyStats(), samples: 3, hit: 2, empty: 1, lastSampleAt: 1_000 }
    savePolicyFile(file, { academic: { deepseek: stats } }, 2_000)

    const stored = JSON.parse(await readFile(file, 'utf8')) as { version: number }
    expect(stored.version).toBe(STORE_VERSION)

    const loaded = loadPolicyFile(file, 5_000)
    expect(loaded?.classes.academic?.deepseek?.hit).toBe(2)
    expect(loaded?.updatedAt).toBe(2_000)
  })

  it('returns undefined for a missing file', async () => {
    const dir = await directory()
    expect(loadPolicyFile(join(dir, 'missing.json'))).toBeUndefined()
  })

  it('backs up a corrupt file and starts fresh', async () => {
    const dir = await directory()
    const file = join(dir, 'search-policy.json')
    await writeFile(file, '{not json')

    expect(loadPolicyFile(file, 7_000)).toBeUndefined()
    await expect(readFile(`${file}.corrupt-7000`, 'utf8')).resolves.toBe('{not json')
  })

  it('backs up an incompatible version', async () => {
    const dir = await directory()
    const file = join(dir, 'search-policy.json')
    await writeFile(file, JSON.stringify({ version: 99, updatedAt: 1, classes: {} }))

    expect(loadPolicyFile(file, 8_000)).toBeUndefined()
    await expect(readFile(`${file}.corrupt-8000`, 'utf8')).resolves.toContain('"version":99')
  })

  it('ignores malformed provider records', async () => {
    const dir = await directory()
    const file = join(dir, 'search-policy.json')
    await writeFile(file, JSON.stringify({
      version: STORE_VERSION,
      updatedAt: 1,
      classes: {
        general: {
          broken: 'nope',
          deepseek: { samples: 2, hit: 1, lastSampleAt: 1 },
        },
      },
    }))

    const loaded = loadPolicyFile(file)
    expect(Object.keys(loaded?.classes.general ?? {})).toEqual(['deepseek'])
    expect(loaded?.classes.general?.deepseek?.latencyEmaMs).toBe(1_000)
  })

  it('resolves the data directory from CORIDIS_DATA_DIR', () => {
    expect(defaultStorePath({ CORIDIS_DATA_DIR: '/repo/.dsh' }, '/tmp/work'))
      .toBe('/repo/.dsh/search-policy.json')
    expect(defaultStorePath({}, '/tmp/work'))
      .toBe('/tmp/work/.coridis-home/search-policy.json')
  })
})