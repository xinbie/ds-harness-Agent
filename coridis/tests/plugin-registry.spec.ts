import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { presetPath, readPreset } from '@coridis/app-boot'

const root = fileURLToPath(new URL('..', import.meta.url))

/**
 * Optional plugin packages must only be referenced by preset YAML — for the
 * shipped interactive apps. `apps/bench` is the harness-bench scoring bundle:
 * it is a fixed, preset-less composition and imports its tools directly (see
 * docs/harness-bench.md), so it is intentionally not scanned here.
 */
const OPTIONAL_PREFIXES = ['@coridis/web-search-', '@coridis/web-fetch-', '@coridis/tool-web']

function sourceSpecifiers(directory: string): string[] {
  const specifiers: string[] = []
  for (const entry of readdirSync(directory)) {
    const path = join(directory, entry)
    if (statSync(path).isDirectory()) {
      specifiers.push(...sourceSpecifiers(path))
      continue
    }
    if (!path.endsWith('.ts')) continue
    const source = readFileSync(path, 'utf8')
    for (const match of source.matchAll(/(?:from|import)\s*\(?\s*'([^']+)'/g)) {
      specifiers.push(match[1] ?? '')
    }
  }
  return specifiers
}

/** Provider/tool packages that must have a manual-host wrapper under src/plugins. */
function integratedPackages(): string[] {
  const names: string[] = []
  for (const base of ['packages/llm', 'packages/web']) {
    for (const entry of readdirSync(join(root, base))) {
      const manifestPath = join(root, base, entry, 'package.json')
      if (!existsSync(manifestPath)) continue
      const { name } = JSON.parse(readFileSync(manifestPath, 'utf8')) as { name?: string }
      if (name === undefined) continue
      if (
        name.startsWith('@coridis/llm-')
        || name.startsWith('@coridis/web-search-')
        || name.startsWith('@coridis/web-fetch-')
        || name.startsWith('@coridis/tool-')
      ) {
        names.push(name)
      }
    }
  }
  return names
}

function manifestDependencies(file: string): string[] {
  const manifest = JSON.parse(readFileSync(file, 'utf8')) as {
    dependencies?: Record<string, string>
    devDependencies?: Record<string, string>
  }
  return [...Object.keys(manifest.dependencies ?? {}), ...Object.keys(manifest.devDependencies ?? {})]
}

describe('plugin registry', () => {
  it('keeps optional plugins out of app sources', () => {
    for (const app of ['apps/tui/src', 'apps/cli/src']) {
      const hits = sourceSpecifiers(join(root, app))
        .filter(specifier => OPTIONAL_PREFIXES.some(prefix => specifier.startsWith(prefix)))
      expect(hits).toEqual([])
    }
  })

  it('keeps optional plugins out of app manifests', () => {
    for (const app of ['apps/tui/package.json', 'apps/cli/package.json']) {
      const hits = manifestDependencies(join(root, app))
        .filter(name => OPTIONAL_PREFIXES.some(prefix => name.startsWith(prefix)))
      expect(hits).toEqual([])
    }
  })

  it('wraps every integrated plugin under src/plugins', () => {
    const wrappers = new Set(sourceSpecifiers(join(root, 'src/plugins')))
    const missing = integratedPackages().filter(name => !wrappers.has(name))
    expect(missing).toEqual([])
  })

  it('resolves every preset row from the app anchor without app dependencies', async () => {
    const preset = await readPreset(presetPath(join(root, 'presets'), 'standard'), 'standard')
    const anchor = join(root, 'apps/tui/package.json')
    const requireFromApp = createRequire(anchor)

    for (const row of preset.plugins) {
      expect(() => requireFromApp.resolve(`${row.name}/package.json`)).not.toThrow()
    }

    const names = preset.plugins.map(plugin => plugin.name)
    expect(names).toEqual(expect.arrayContaining([
      '@coridis/tool-web',
      '@coridis/web-search-deepseek',
      '@coridis/web-search-tavily',
      '@coridis/web-search-serper',
      '@coridis/web-search-multi',
      '@coridis/web-search-policy',
      '@coridis/web-fetch-deepseek',
      '@coridis/web-fetch-tavily',
      '@coridis/web-fetch-multi',
      '@coridis/web-fetch-policy',
    ]))
  })
})
