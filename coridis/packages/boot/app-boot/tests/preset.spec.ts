import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  PresetError,
  presetLayer,
  presetPath,
  readPreset,
} from '../src/index.ts'

let root: string | undefined

afterEach(async () => {
  if (root !== undefined) await rm(root, { recursive: true, force: true })
  root = undefined
})

async function presetFile(source: string, name = 'standard'): Promise<string> {
  root ??= await mkdtemp(join(tmpdir(), 'coridis-preset-'))
  const file = join(root, `${name}.yml`)
  await writeFile(file, source)
  return file
}

describe('presets', () => {
  it('reads plugin rows and converts them into an insert layer', async () => {
    const file = await presetFile([
      'id: standard',
      'name: Standard',
      'description: Web tools.',
      'plugins:',
      '  - id: web-search-deepseek',
      "    name: '@coridis/web-search-deepseek'",
      '    config:',
      '      timeoutMs: 30000',
      '  - id: tool-web',
      "    name: '@coridis/tool-web'",
      '    config:',
      '      search: true',
      '      fetch: false',
      'updates:',
      '  - id: web',
      '    config:',
      '      searchProvider: deepseek',
      '',
    ].join('\n'))

    const preset = await readPreset(file, 'standard')
    expect(preset).toEqual({
      id: 'standard',
      name: 'Standard',
      description: 'Web tools.',
      plugins: [
        {
          id: 'web-search-deepseek',
          name: '@coridis/web-search-deepseek',
          config: { timeoutMs: 30_000 },
        },
        {
          id: 'tool-web',
          name: '@coridis/tool-web',
          config: { search: true, fetch: false },
        },
      ],
      updates: [{
        id: 'web',
        config: { searchProvider: 'deepseek' },
      }],
    })
    expect(presetLayer(preset)).toEqual({
      insert: preset.plugins,
      updates: preset.updates,
    })
  })

  it('allows an empty plugin list', async () => {
    const file = await presetFile('id: minimal\nplugins: []\n', 'minimal')
    expect(await readPreset(file, 'minimal')).toEqual({
      id: 'minimal',
      plugins: [],
    })
  })

  it('rejects invalid ids, paths, and plugin rows', async () => {
    expect(() => presetPath('/tmp', '../escape')).toThrow(PresetError)

    const wrongId = await presetFile('id: other\nplugins: []\n')
    await expect(readPreset(wrongId, 'standard')).rejects.toThrow(/declares id "other"/)

    const noPlugins = await presetFile('id: standard\n')
    await expect(readPreset(noPlugins)).rejects.toThrow(/must declare a "plugins" array/)

    const duplicate = await presetFile([
      'id: standard',
      'plugins:',
      '  - id: tool-web',
      "    name: '@coridis/tool-web'",
      '  - id: tool-web',
      "    name: '@coridis/tool-web'",
      '',
    ].join('\n'))
    await expect(readPreset(duplicate)).rejects.toThrow(/duplicate plugin id "tool-web"/)

    const duplicateUpdate = await presetFile([
      'id: standard',
      'plugins: []',
      'updates:',
      '  - id: web',
      '    config: {}',
      '  - id: web',
      '    config: {}',
      '',
    ].join('\n'))
    await expect(readPreset(duplicateUpdate)).rejects.toThrow(/duplicate update id "web"/)

    const badRow = await presetFile([
      'id: standard',
      'plugins:',
      '  - id: tool-web',
      '',
    ].join('\n'))
    await expect(readPreset(badRow)).rejects.toThrow(/invalid "name"/)
  })
})
