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
      '@coridis/llm-openai',
      '@coridis/llm-anthropic',
      '@coridis/llm-gemini',
      '@coridis/web-search-deepseek',
      '@coridis/web-search-tavily',
      '@coridis/web-search-serper',
      '@coridis/web-search-multi',
      '@coridis/web-search-policy',
      '@coridis/web-fetch-deepseek',
      '@coridis/web-fetch-tavily',
      '@coridis/web-fetch-firecrawl',
      '@coridis/web-fetch-multi',
      '@coridis/web-fetch-policy',
      '@coridis/tool-web',
      '@coridis/tool-ocr',
      '@coridis/tool-vision',
    ])
    expect(manifest.updates).toEqual([{
      id: 'web',
      config: {
        searchProvider: 'policy',
        fetchProvider: 'policy',
      },
    }])
  })

  it('routes anti-bot sites to firecrawl without manual switching', async () => {
    const manifest = await preset('standard')
    const policy = manifest.plugins.find(plugin => plugin.id === 'web-fetch-policy')
    const config = policy?.config as
      | { preferred?: readonly { host: string; provider: string }[]; escalateTo?: string }
      | undefined
    expect(config?.escalateTo).toBe('firecrawl')
    expect(config?.preferred).toEqual(expect.arrayContaining([
      { host: 'bilibili.com', provider: 'firecrawl' },
      { host: 'b23.tv', provider: 'firecrawl' },
      { host: 'douyin.com', provider: 'firecrawl' },
      { host: 'iesdouyin.com', provider: 'firecrawl' },
    ]))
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
