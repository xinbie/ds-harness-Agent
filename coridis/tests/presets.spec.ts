import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { readPreset } from '@coridis/app-boot'

function preset(name: string): Promise<Awaited<ReturnType<typeof readPreset>>> {
  return readPreset(
    fileURLToPath(new URL(`../presets/${name}.yml`, import.meta.url)),
    name,
  )
}

describe('shipped presets', () => {
  it('standard mounts search/fetch providers and selects each backend', async () => {
    const manifest = await preset('standard')
    expect(manifest.plugins.map(plugin => plugin.name)).toEqual([
      '@coridis/web-search-deepseek',
      '@coridis/web-search-tavily',
      '@coridis/web-search-serper',
      '@coridis/web-search-multi',
      '@coridis/web-search-policy',
      '@coridis/web-fetch-deepseek',
      '@coridis/web-fetch-tavily',
      '@coridis/web-fetch-multi',
      '@coridis/web-fetch-policy',
      '@coridis/tool-web',
    ])
    expect(manifest.updates).toEqual([{
      id: 'web',
      config: {
        searchProvider: 'policy',
        fetchProvider: 'policy',
      },
    }])
  })

  it('minimal mounts no optional tools', async () => {
    expect((await preset('minimal')).plugins).toEqual([])
  })

  it('tavily mounts the Tavily provider and both web tools', async () => {
    const manifest = await preset('tavily')
    expect(manifest.plugins.map(plugin => plugin.name)).toEqual([
      '@coridis/web-search-tavily',
      '@coridis/tool-web',
    ])
  })
})
