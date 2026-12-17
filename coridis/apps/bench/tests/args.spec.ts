import { describe, expect, it } from 'vitest'
import { parseArgs, UsageError } from '../src/args.ts'

describe('bench argv parsing', () => {
  it('accepts the fixed six-argument Runner shape', () => {
    const args = parseArgs(['--baseurl', 'https://bench.test/model/v1', '--key', 'demo-key', 'prompt', '求 19 与 23 的和'])
    expect(args).toEqual({
      baseUrl: 'https://bench.test/model/v1',
      key: 'demo-key',
      prompt: '求 19 与 23 的和',
    })
  })

  it('keeps spaces, newlines, and quotes inside the prompt argument', () => {
    const prompt = '第一行\n第二行 "引号" and [附件 1](https://x.test/a.png)'
    expect(parseArgs(['--baseurl', 'u', '--key', 'k', 'prompt', prompt]).prompt).toBe(prompt)
  })

  it('rejects wrong order, wrong count, and empty values', () => {
    expect(() => parseArgs([])).toThrow(UsageError)
    expect(() => parseArgs(['--key', 'k', '--baseurl', 'u', 'prompt', 'p'])).toThrow(UsageError)
    expect(() => parseArgs(['--baseurl', 'u', '--key', 'k', 'prompt', 'p', 'extra'])).toThrow(UsageError)
    expect(() => parseArgs(['--baseurl', '', '--key', 'k', 'prompt', 'p'])).toThrow(UsageError)
    expect(() => parseArgs(['--baseurl', 'u', '--key', '', 'prompt', 'p'])).toThrow(UsageError)
    expect(() => parseArgs(['--baseurl', 'u', '--key', 'k', 'prompt', ''])).toThrow(UsageError)
  })
})
