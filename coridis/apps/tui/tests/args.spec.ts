import { describe, expect, it } from 'vitest'
import { parseArgs, UsageError } from '../src/args.ts'

describe('TUI arguments', () => {
  it('uses interactive defaults', () => {
    expect(parseArgs([])).toEqual({
      mode: 'run',
      profile: 'tui',
      preset: 'standard',
      patches: [],
      color: 'auto',
      unicode: true,
    })
  })

  it('parses model, workspace, preset, patching, and an initial prompt', () => {
    expect(parseArgs([
      '--profile', 'dev',
      '--preset=minimal',
      '--model=fake-model',
      '--workspace', '/tmp/work',
      '--patch', 'a.yml',
      '--patch=b.yml',
      'hello', 'world',
    ])).toEqual({
      mode: 'run',
      profile: 'dev',
      preset: 'minimal',
      patches: ['a.yml', 'b.yml'],
      color: 'auto',
      unicode: true,
      model: 'fake-model',
      workspace: '/tmp/work',
      initialPrompt: 'hello world',
    })
  })

  it('handles color and glyph overrides', () => {
    expect(parseArgs(['--no-color'])).toMatchObject({ color: 'mono' })
    expect(parseArgs(['--color', 'truecolor'])).toMatchObject({ color: 'truecolor' })
    expect(parseArgs(['--color=256'])).toMatchObject({ color: '256' })
    expect(parseArgs(['--ascii'])).toMatchObject({ unicode: false })
  })

  it('returns help and version before parsing other options', () => {
    expect(parseArgs(['--help', '--bogus'])).toEqual({ mode: 'help' })
    expect(parseArgs(['-v'])).toEqual({ mode: 'version' })
  })

  it('rejects unknown options and missing values', () => {
    expect(() => parseArgs(['--bogus'])).toThrow(UsageError)
    expect(() => parseArgs(['--profile'])).toThrow('--profile requires a value')
    expect(() => parseArgs(['--preset'])).toThrow('--preset requires a value')
    expect(() => parseArgs(['--color=rainbow'])).toThrow('--color must be')
  })
})
