import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { afterEach, describe, expect, it } from 'vitest'
import { WebRuntime } from '@coridis/web'
import * as policyPlugin from '../src/index.ts'
import { loadPolicyFile } from '../src/store.ts'

let root: string | undefined

afterEach(async () => {
  if (root !== undefined) await rm(root, { recursive: true, force: true })
  root = undefined
})

async function mount(options: {
  failOnly?: boolean
  storePath?: string
  candidates?: readonly string[]
} = {}): Promise<{ ctx: Context; fiber: Awaited<ReturnType<Context['plugin']>>; events: unknown[] }> {
  const ctx = new Context()
  await ctx.plugin(WebRuntime, { searchProvider: 'policy' })
  ctx.web.registerSearchProvider({
    id: 'a',
    async search() {
      if (options.failOnly === true) throw new Error('a down')
      return { sources: [{ title: 'A', url: 'https://example.com/a' }] }
    },
  })
  ctx.web.registerSearchProvider({
    id: 'b',
    async search() {
      return { sources: [{ title: 'B', url: 'https://example.com/b' }] }
    },
  })
  const fiber = await ctx.plugin(policyPlugin, {
    candidates: options.candidates ?? ['a', 'b'],
    exploration: 0,
    persist: options.storePath === undefined ? false : true,
    ...(options.storePath === undefined ? {} : { storePath: options.storePath }),
  })
  const events: unknown[] = []
  ctx.on('web/policy-choice', choice => { events.push(choice) })
  return { ctx, fiber, events }
}

describe('web-search-policy plugin', () => {
  it('routes searches through the selected backend and emits a choice', async () => {
    const { ctx, events } = await mount()

    const result = await ctx.web.search({ query: 'cordis docs' })

    expect(result.sources).toHaveLength(1)
    expect(['https://example.com/a', 'https://example.com/b']).toContain(result.sources[0]?.url)
    expect(events).toHaveLength(1)
    expect(events[0]).toMatchObject({ cls: 'general' })
  })

  it('records failures and exposes them in the snapshot', async () => {
    const { ctx } = await mount({ failOnly: true, candidates: ['a'] })

    await expect(ctx.web.search({ query: 'q' })).rejects.toThrow('a down')

    const snapshot = ctx.searchPolicy?.snapshot() as {
      general?: Record<string, { samples: number; cooling: boolean }>
    }
    expect(snapshot.general?.a?.samples).toBeGreaterThan(0)
  })

  it('writes the memory file when the policy fiber is disposed', async () => {
    root = await mkdtemp(join(tmpdir(), 'coridis-policy-plugin-'))
    const storePath = join(root, '.dsh', 'search-policy.json')
    const { ctx, fiber } = await mount({ storePath, candidates: ['a'] })

    await ctx.web.search({ query: 'q' })
    await fiber.dispose()

    const file = loadPolicyFile(storePath)
    expect(file?.classes.general?.a?.samples).toBeGreaterThan(0)
  })
})