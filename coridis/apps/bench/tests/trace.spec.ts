import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { TraceWriter } from '../src/trace.ts'

let root: string | undefined

afterEach(async () => {
  if (root !== undefined) await rm(root, { recursive: true, force: true })
  root = undefined
})

function writer(): TraceWriter {
  return new TraceWriter(() => 1_700_000_000_000)
}

async function lines(path: string): Promise<Record<string, unknown>[]> {
  const raw = await readFile(path, 'utf8')
  expect(raw.endsWith('\n')).toBe(false)
  return raw.split('\n').map(line => JSON.parse(line) as Record<string, unknown>)
}

describe('bench trace writer', () => {
  it('numbers seq continuously, uses turn 0 for system, and streams to disk', async () => {
    root = await mkdtemp(join(tmpdir(), 'coridis-bench-trace-'))
    const trace = writer()
    trace.system('system line')
    trace.user('user line')
    trace.assistant('')
    trace.tool('write_file', { path: 'answer.txt', text: '42' }, '写入成功')
    trace.assistant('42')

    const path = join(root, 'trace.jsonl')
    trace.begin(path)
    // The file already contains the lines appended so far.
    expect((await readFile(path, 'utf8')).split('\n')).toHaveLength(5)
    trace.close()
    expect(trace.close().endsWith('trace.jsonl')).toBe(true)

    const records = await lines(path)
    expect(records.map(record => record.seq)).toEqual([0, 1, 2, 3, 4])
    expect(records.map(record => record.turn)).toEqual([0, 1, 1, 1, 1])
    expect(records[0]?.content).toBe('system line')
    expect(records[1]?.content).toBe('user line')
    expect(records[3]).toMatchObject({
      role: 'tool',
      name: 'write_file',
      arguments: { path: 'answer.txt', text: '42' },
      result: '写入成功',
    })
    expect(records[3]?.content).toBeUndefined()
    expect(records[3]?.end_time).toBeGreaterThanOrEqual(records[3]?.time as number)
  })

  it('appends incrementally so a killed agent leaves a valid prefix', async () => {
    root = await mkdtemp(join(tmpdir(), 'coridis-bench-trace-'))
    const trace = writer()
    trace.system('s')
    const path = join(root, 'inc.jsonl')
    trace.begin(path)
    trace.user('u')
    trace.assistant('a')
    trace.close()

    const records = await lines(path)
    expect(records.map(record => record.seq)).toEqual([0, 1, 2])
    expect(records[2]?.content).toBe('a')
  })

  it('stops with a valid notice line instead of exceeding the byte cap', async () => {
    root = await mkdtemp(join(tmpdir(), 'coridis-bench-trace-'))
    const trace = writer()
    const path = join(root, 'big.jsonl')
    trace.begin(path)
    for (let index = 0; index < 60; index++) {
      trace.assistant('z'.repeat(100_000))
    }
    trace.close()

    const size = (await readFile(path)).byteLength
    expect(size).toBeLessThanOrEqual(4 * 1024 * 1024)
    const records = await lines(path)
    const last = records[records.length - 1]
    expect(last?.role).toBe('system')
    expect(String(last?.content)).toContain('truncated')
    expect(records.map(record => record.seq)).toEqual(records.map((_, index) => index))
  })
})
