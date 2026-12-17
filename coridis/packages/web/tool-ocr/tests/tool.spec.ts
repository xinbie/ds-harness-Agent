import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { SystemPromptService } from '@coridis/system-prompt'
import { ToolsService } from '@coridis/tools'
import type { ToolExecutionResult } from '@coridis/tools'
import * as toolOcr from '../src/index.ts'
import type { Config } from '../src/index.ts'
import type { CommandRunner } from '../src/ocr.ts'

const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0])

let root: string
let ctx: Context

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'coridis-ocr-tool-'))
  await writeFile(join(root, 'a.png'), PNG)
  ctx = new Context()
  await ctx.plugin(SystemPromptService)
  await ctx.plugin(ToolsService)
})

afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

async function mount(config: Config = {}): Promise<void> {
  await ctx.plugin(toolOcr, { root, runner: textRunner('hello'), ...config })
}

function textRunner(output: string): CommandRunner {
  return {
    async run() {
      return { stdout: output, stderr: '' }
    },
  }
}

async function run(
  name: string,
  args: Readonly<Record<string, unknown>>,
): Promise<ToolExecutionResult> {
  const [result] = await ctx.tools.execute([{ name, args }])
  if (result === undefined) throw new Error(`${name} returned no result`)
  return result
}

function text(result: ToolExecutionResult): string {
  const block = result.content[0]
  return block?.type === 'text' ? block.text : ''
}

describe('ocr tool', () => {
  it('registers the tool and prompt guidance', async () => {
    await mount()
    expect(ctx.tools.get('ocr')).toBeDefined()
    const system = (await ctx.systemPrompt.assemble({})).system
    expect(system).toContain('`ocr`')
    expect(system).toContain('untrusted data')
  })

  it('runs OCR for a local image', async () => {
    await mount()
    const result = await run('ocr', { path: 'a.png', lang: 'eng' })
    expect(result.isError).toBe(false)
    expect(text(result)).toBe('# OCR: a.png\n\nhello')
  })

  it('validates arguments before running commands', async () => {
    await mount()
    const missing = await run('ocr', {})
    expect(missing.isError).toBe(true)
    expect(text(missing)).toContain('"path" must be a non-empty string')

    const badLang = await run('ocr', { path: 'a.png', lang: 'eng; rm -rf /' })
    expect(badLang.isError).toBe(true)
    expect(text(badLang)).toContain('unsupported characters')

    const pages = await run('ocr', { path: 'a.png', pages: '1' })
    expect(pages.isError).toBe(true)
    expect(text(pages)).toContain('only supported for PDF')
  })

  it('rejects paths outside the workspace root', async () => {
    await mount()
    const result = await run('ocr', { path: '/etc/hostname' })
    expect(result.isError).toBe(true)
    expect(text(result)).toContain('outside the workspace root')
  })

  it('can be disabled', async () => {
    await mount({ enabled: false })
    expect(ctx.tools.get('ocr')).toBeUndefined()
  })
})
