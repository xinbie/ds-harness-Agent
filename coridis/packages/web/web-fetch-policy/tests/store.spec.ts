import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { defaultStorePath, loadPolicyFile, savePolicyFile, STORE_VERSION } from '../src/store.ts'
import { emptyStats } from '../src/engine.ts'

let root: string | undefined

afterEach(async () => {
  if (root !== undefined) await rm(root, { recursive: true, force: true })
  root = undefined
})

async function directory(): Promise<string> {
  root ??= await mkdtemp(join(tmpdir(), 'coridis-fetch-policy-'))
  return root
}

describe('fetch policy store', () => {
  it('round-trips aggregates through the memory file', async () => {
    const dir = await directory()
    const file = join(dir, '.dsh', 'fetch-policy.json')
    const stats = { ...emptyStats(), samples: 4, hit: 3, empty: 1, reFetch: 2, lastSampleAt: 1_000 }
    savePolicyFile(file, { academic: { deepseek: stats } }, 2_000)

    const stored = JSON.parse(await readFile(file, 'utf8')) as { version: number }
    expect(stored.version).toBe(STORE_VERSION)

    const loaded = loadPolicyFile(file, 5_000)
    expect(loaded?.classes.academic?.deepseek).toMatchObject({ hit: 3, reFetch: 2 })
    expect(loaded?.updatedAt).toBe(2_000)
  })

  it('returns undefined for a missing file', async () => {
    expect(loadPolicyFile(join(await directory(), 'missing.json'))).toBeUndefined()
  })

  it('backs up a corrupt file and starts fresh', async () => {
    const dir = await directory()
    const file = join(dir, 'fetch-policy.json')
    await writeFile(file, '{oops')

    expect(loadPolicyFile(file, 7_000)).toBeUndefined()
    await expect(readFile(`${file}.corrupt-7000`, 'utf8')).resolves.toBe('{oops')
  })

  it('backs up an incompatible version', async () => {
    const dir = await directory()
    const file = join(dir, 'fetch-policy.json')
    await writeFile(file, JSON.stringify({ version: 2, updatedAt: 1, classes: {} }))

    expect(loadPolicyFile(file, 8_000)).toBeUndefined()
    await expect(readFile(`${file}.corrupt-8000`, 'utf8')).resolves.toContain('"version":2')
  })

  it('drops malformed provider records', async () => {
    const dir = await directory()
    const file = join(dir, 'fetch-policy.json')
    await writeFile(file, JSON.stringify({
      version: STORE_VERSION,
      updatedAt: 1,
      classes: { general: { broken: 'nope', http: { samples: 2, hit: 2, lastSampleAt: 1 } } },
    }))

    const loaded = loadPolicyFile(file)
    expect(Object.keys(loaded?.classes.general ?? {})).toEqual(['http'])
    expect(loaded?.classes.general?.http?.latencyEmaMs).toBe(1_000)
  })

  it('uses a fetch-specific file name in the default path', () => {
    expect(defaultStorePath({ CORIDIS_DATA_DIR: '/repo/.dsh' }, '/tmp/work'))
      .toBe('/repo/.dsh/fetch-policy.json')
    expect(defaultStorePath({}, '/tmp/work'))
      .toBe('/tmp/work/.coridis-home/fetch-policy.json')
  })
})