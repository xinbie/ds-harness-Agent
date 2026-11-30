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
  await ctx.plugin(WebRuntime, { fetchProvider: 'policy' })
  ctx.web.registerFetchProvider({
    id: 'a',
    async fetch(request) {
      if (options.failOnly === true) throw new Error('a down')
      return { url: request.url, title: 'A', text: 'Body A' }
    },
  })
  ctx.web.registerFetchProvider({
    id: 'b',
    async fetch(request) {
      return { url: request.url, text: 'Body B' }
    },
  })
  const fiber = await ctx.plugin(policyPlugin, {
    candidates: options.candidates ?? ['a', 'b'],
    exploration: 0,
    persist: options.storePath === undefined ? false : true,
    ...(options.storePath === undefined ? {} : { storePath: options.storePath }),
  })
  const events: unknown[] = []
  ctx.on('web/fetch-policy-choice', choice => { events.push(choice) })
  return { ctx, fiber, events }
}

describe('web-fetch-policy plugin', () => {
  it('routes fetches through the selected extractor and emits a choice', async () => {
    const { ctx, events } = await mount()

    const result = await ctx.web.fetch({ url: 'https://example.com/page' })

    expect(['Body A', 'Body B']).toContain(result.text)
    expect(events).toHaveLength(1)
    expect(events[0]).toMatchObject({ cls: 'general' })
  })

  it('records failures and exposes them in the snapshot', async () => {
    const { ctx } = await mount({ failOnly: true, candidates: ['a'] })

    await expect(ctx.web.fetch({ url: 'https://example.com/page' })).rejects.toThrow('a down')

    const snapshot = ctx.fetchPolicy?.snapshot() as {
      general?: Record<string, { samples: number; cooling: boolean }>
    }
    expect(snapshot.general?.a?.samples).toBeGreaterThan(0)
  })

  it('writes the fetch memory file when the policy fiber is disposed', async () => {
    root = await mkdtemp(join(tmpdir(), 'coridis-fetch-policy-plugin-'))
    const storePath = join(root, '.dsh', 'fetch-policy.json')
    const { ctx, fiber } = await mount({ storePath, candidates: ['a'] })

    await ctx.web.fetch({ url: 'https://arxiv.org/abs/1' })
    await fiber.dispose()

    const file = loadPolicyFile(storePath)
    expect(file?.classes.academic?.a?.samples).toBeGreaterThan(0)
  })
})