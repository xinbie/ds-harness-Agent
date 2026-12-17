import { mkdtemp, mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { runBenchTask } from '../src/agent.ts'

let root: string

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'coridis-bench-run-'))
  vi.stubEnv('DEEPSEEK_API_KEY', '')
  vi.stubEnv('TAVILY_API_KEY', '')
  vi.stubEnv('SERPER_API_KEY', '')
  vi.stubEnv('FIRECRAWL_API_KEY', '')
  vi.stubEnv('HB_BENCH_DEADLINE_MS', '')
  vi.stubEnv('HB_BENCH_ARTIFACT_DIR', '')
  vi.stubEnv('HB_BENCH_MODEL_CALL_LIMIT', '')
})

afterEach(async () => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
  await rm(root, { recursive: true, force: true })
})

interface TraceRecord {
  seq: number
  turn: number
  role: string
  content?: string
  name?: string
  arguments?: Record<string, unknown>
  result?: string
}

describe('bench task runner', () => {
  it('drives the loop, writes files, and produces a validated outcome', async () => {
    const bodies: unknown[] = []
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      expect(url).toBe('https://bench.test/v1/chat/completions')
      expect((init?.headers as Record<string, string>).authorization).toBe('Bearer demo-key')
      const body = JSON.parse(String(init?.body)) as { messages: { role: string; content: string }[] }
      bodies.push(body)

      if (bodies.length === 1) {
        expect(body.messages[0]).toEqual({ role: 'system', content: expect.any(String) })
        expect(body.messages[0]?.content).toContain('never cite a page you have not opened')
        expect(body.messages[0]?.content).toContain('Fetch only when the snippet lacks')
        return new Response(JSON.stringify({
          choices: [{
            message: {
              content: '',
              tool_calls: [{
                id: 'call-1',
                type: 'function',
                function: { name: 'write_file', arguments: '{"path":"answer.txt","text":"42"}' },
              }],
            },
            finish_reason: 'tool_calls',
          }],
        }), { status: 200, headers: { 'content-type': 'application/json' } })
      }
      return new Response(JSON.stringify({
        choices: [{ message: { content: '42', tool_calls: undefined }, finish_reason: 'stop' }],
      }), { status: 200, headers: { 'content-type': 'application/json' } })
    }))

    const outcome = await runBenchTask({
      baseUrl: 'https://bench.test/v1',
      key: 'demo-key',
      prompt: '把 42 写入 answer.txt，最后只输出 42。',
      cwd: root,
      maxSteps: 10,
    })

    expect(outcome.answer).toBe('42')
    expect(outcome.outputs).toEqual([{ path: 'answer.txt', content: '输出文件' }])
    expect(await readFile(join(root, 'answer.txt'), 'utf8')).toBe('42')
    expect((await stat(outcome.trace)).isFile()).toBe(true)

    const raw = await readFile(outcome.trace, 'utf8')
    expect(raw.endsWith('\n')).toBe(false)
    const lines = raw
      .split('\n')
      .map(line => JSON.parse(line) as TraceRecord)
    expect(lines.map(line => line.seq)).toEqual(lines.map((_, index) => index))
    expect(lines[0]).toMatchObject({ turn: 0, role: 'system' })
    expect(lines[1]).toMatchObject({ turn: 1, role: 'user' })
    expect(lines[1]?.content).toContain('把 42 写入 answer.txt')
    expect(lines[2]?.role).toBe('assistant')
    expect(lines[3]).toMatchObject({
      role: 'tool',
      name: 'write_file',
      arguments: { path: 'answer.txt', text: '42' },
    })
    expect(lines[3]?.result).toBeTruthy()
    expect(lines[4]).toMatchObject({ role: 'assistant', content: '42' })
    expect(bodies).toHaveLength(2)
  })

  it('keeps attachment links out of the trace user line', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({
      choices: [{ message: { content: 'done' }, finish_reason: 'stop' }],
    }), { status: 200, headers: { 'content-type': 'application/json' } })))

    const outcome = await runBenchTask({
      baseUrl: 'https://bench.test/v1',
      key: 'k',
      prompt: '看看 [附件 1](http://127.0.0.1/x.png) 并回答。',
      cwd: root,
      maxSteps: 5,
    })

    const lines = (await readFile(outcome.trace, 'utf8'))
      .split('\n')
      .map(line => JSON.parse(line) as TraceRecord)
    const user = lines.find(line => line.role === 'user')
    expect(user?.content).not.toContain('http://')
    expect(user?.content).toContain('[附件 1]')
  })

  it('submits a partial result at the soft deadline instead of hanging', async () => {
    vi.stubGlobal('fetch', vi.fn((...args: Parameters<typeof fetch>) => {
      const init = args[1]
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new Error('aborted')))
      })
    }))

    const outcome = await runBenchTask({
      baseUrl: 'https://bench.test/v1',
      key: 'k',
      prompt: '慢慢来。',
      cwd: root,
      maxSteps: 5,
      overallTimeoutMs: 80,
    })

    expect(outcome.answer).toBe('(no answer generated)')
    expect(outcome.notes.join('\n')).toContain('soft deadline')
    expect(outcome.notes.join('\n')).toContain('placeholder')
    expect((await stat(outcome.trace)).isFile()).toBe(true)
  })

  it('retains per-task artifacts when HB_BENCH_ARTIFACT_DIR is set', async () => {
    const artifacts = await mkdtemp(join(tmpdir(), 'coridis-bench-artifacts-'))
    vi.stubEnv('HB_BENCH_ARTIFACT_DIR', artifacts)
    let calls = 0
    vi.stubGlobal('fetch', vi.fn(async () => {
      calls++
      if (calls === 1) {
        return new Response(JSON.stringify({
          choices: [{
            message: {
              content: '',
              tool_calls: [{
                id: 'call-1',
                type: 'function',
                function: { name: 'write_file', arguments: '{"path":"answer.txt","text":"42"}' },
              }],
            },
            finish_reason: 'tool_calls',
          }],
        }), { status: 200, headers: { 'content-type': 'application/json' } })
      }
      return new Response(JSON.stringify({
        choices: [{ message: { content: '42' }, finish_reason: 'stop' }],
      }), { status: 200, headers: { 'content-type': 'application/json' } })
    }))

    try {
      const outcome = await runBenchTask({
        baseUrl: 'https://bench.test/v1',
        key: 'k',
        prompt: '把 42 写入 answer.txt。',
        cwd: root,
        maxSteps: 5,
      })
      const directories = await readdir(artifacts)
      expect(directories).toHaveLength(1)
      const directory = join(artifacts, directories[0]!)
      expect(await readFile(join(directory, 'prompt.txt'), 'utf8')).toContain('把 42')
      expect(await readFile(join(directory, 'answer.txt'), 'utf8')).toBe('42')
      expect(await readFile(join(directory, 'outputs', 'answer.txt'), 'utf8')).toBe('42')
      expect((await stat(join(directory, 'trace.jsonl'))).isFile()).toBe(true)
      expect(outcome.answer).toBe('42')
    } finally {
      await rm(artifacts, { recursive: true, force: true })
    }
  })

  it('recovers a step-limited run with a final no-tools answer', async () => {
    let calls = 0
    vi.stubGlobal('fetch', vi.fn(async () => {
      calls++
      if (calls <= 2) {
        return new Response(JSON.stringify({
          choices: [{
            message: {
              content: '',
              tool_calls: [{
                id: `call-${calls}`,
                type: 'function',
                function: { name: 'write_file', arguments: '{"path":"notes.txt","text":"working"}' },
              }],
            },
            finish_reason: 'tool_calls',
          }],
        }), { status: 200, headers: { 'content-type': 'application/json' } })
      }
      return new Response(JSON.stringify({
        choices: [{ message: { content: 'recovered answer' }, finish_reason: 'stop' }],
      }), { status: 200, headers: { 'content-type': 'application/json' } })
    }))

    const outcome = await runBenchTask({
      baseUrl: 'https://bench.test/v1',
      key: 'k',
      prompt: '把进度写入 notes.txt，一直查下去。',
      cwd: root,
      maxSteps: 2,
    })

    expect(outcome.answer).toBe('recovered answer')
    expect(outcome.notes.join('\n')).toContain('recovered with a final no-tools answer')
    const records = (await readFile(outcome.trace, 'utf8'))
      .split('\n')
      .map(line => JSON.parse(line) as TraceRecord)
    expect(records[records.length - 1]).toMatchObject({ role: 'assistant', content: 'recovered answer' })
  })

  it('recovers when the model finishes with an empty final message', async () => {
    let calls = 0
    vi.stubGlobal('fetch', vi.fn(async () => {
      calls++
      return new Response(JSON.stringify({
        choices: [{
          message: { content: calls === 1 ? '   ' : 'recovered from empty final' },
          finish_reason: 'stop',
        }],
      }), { status: 200, headers: { 'content-type': 'application/json' } })
    }))

    const outcome = await runBenchTask({
      baseUrl: 'https://bench.test/v1',
      key: 'k',
      prompt: '看图回答。',
      cwd: root,
      maxSteps: 5,
    })

    expect(outcome.answer).toBe('recovered from empty final')
    expect(outcome.notes.join('\n')).toContain('empty final message')
    const records = (await readFile(outcome.trace, 'utf8'))
      .split('\n')
      .map(line => JSON.parse(line) as TraceRecord)
    expect(records[records.length - 1]).toMatchObject({
      role: 'assistant',
      content: 'recovered from empty final',
    })
  })

  it('submits a non-empty placeholder if recovery is also empty', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({
      choices: [{ message: { content: '' }, finish_reason: 'stop' }],
    }), { status: 200, headers: { 'content-type': 'application/json' } })))

    const outcome = await runBenchTask({
      baseUrl: 'https://bench.test/v1',
      key: 'k',
      prompt: '只回答 ok。',
      cwd: root,
      maxSteps: 5,
    })
    expect(outcome.answer).toBe('(no answer generated)')
    expect(outcome.notes.join('\n')).toContain('placeholder')
  })

  it('audits and rewrites high-risk answers (cutoff dates)', async () => {
    let calls = 0
    vi.stubGlobal('fetch', vi.fn(async () => {
      calls++
      return new Response(JSON.stringify({
        choices: [{
          message: { content: calls === 1 ? '21,509 个' : '21,477 个' },
          finish_reason: 'stop',
        }],
      }), { status: 200, headers: { 'content-type': 'application/json' } })
    }))

    const outcome = await runBenchTask({
      baseUrl: 'https://bench.test/v1',
      key: 'k',
      prompt: '截止到 2026年12月9日，赵泠共计回答多少个问题？',
      cwd: root,
      maxSteps: 5,
    })

    expect(outcome.answer).toBe('21,477 个')
    expect(outcome.notes.join('\n')).toContain('high-risk answer audited and rewritten')
    const records = (await readFile(outcome.trace, 'utf8'))
      .split('\n')
      .map(line => JSON.parse(line) as TraceRecord)
    expect(records[records.length - 1]).toMatchObject({ role: 'assistant', content: '21,477 个' })
    expect(calls).toBe(2)
  })

  it('skips the audit for low-risk questions', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({
      choices: [{ message: { content: '普通回答' }, finish_reason: 'stop' }],
    }), { status: 200, headers: { 'content-type': 'application/json' } }))
    vi.stubGlobal('fetch', fetchMock)

    const outcome = await runBenchTask({
      baseUrl: 'https://bench.test/v1',
      key: 'k',
      prompt: '请简短介绍这个项目。',
      cwd: root,
      maxSteps: 5,
    })
    expect(outcome.answer).toBe('普通回答')
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('stops tool use before the platform model-call limit and submits a final answer', async () => {
    let calls = 0
    vi.stubGlobal('fetch', vi.fn(async () => {
      calls++
      if (calls <= 6) {
        return new Response(JSON.stringify({
          choices: [{
            message: {
              content: '',
              tool_calls: [{
                id: `call-${calls}`,
                type: 'function',
                function: { name: 'write_file', arguments: '{"path":"notes.txt","text":"working"}' },
              }],
            },
            finish_reason: 'tool_calls',
          }],
        }), { status: 200, headers: { 'content-type': 'application/json' } })
      }
      return new Response(JSON.stringify({
        choices: [{ message: { content: 'budget final answer' }, finish_reason: 'stop' }],
      }), { status: 200, headers: { 'content-type': 'application/json' } })
    }))

    const outcome = await runBenchTask({
      baseUrl: 'https://bench.test/v1',
      key: 'k',
      prompt: '把进度写入 notes.txt，一直查下去。',
      cwd: root,
      maxSteps: 16,
    })

    expect(outcome.answer).toBe('budget final answer')
    expect(outcome.notes.join('\n')).toContain('model call budget reached')
    expect(calls).toBe(7)
  })

  it('submits a best-effort answer when the platform model limit is hit', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(
      JSON.stringify({ code: 'model_limit', message: '当前题目达到模型调用上限' }),
      { status: 429, headers: { 'content-type': 'application/json' } },
    )))

    const outcome = await runBenchTask({
      baseUrl: 'https://bench.test/v1',
      key: 'k',
      prompt: '只回答 ok。',
      cwd: root,
      maxSteps: 5,
    })
    expect(outcome.answer).toBe('(no answer generated)')
    expect(outcome.notes.join('\n')).toContain('platform model call limit reached')
  })

  it('retains artifacts even when the run fails', async () => {
    const artifacts = await mkdtemp(join(tmpdir(), 'coridis-bench-artifacts-'))
    vi.stubEnv('HB_BENCH_ARTIFACT_DIR', artifacts)
    vi.stubGlobal('fetch', vi.fn(async () => new Response('boom', { status: 500 })))

    try {
      await expect(runBenchTask({
        baseUrl: 'https://bench.test/v1',
        key: 'k',
        prompt: '会失败的题。',
        cwd: root,
        maxSteps: 5,
      })).rejects.toThrow(/failed \(500\)/)

      const directories = await readdir(artifacts)
      expect(directories).toHaveLength(1)
      const directory = join(artifacts, directories[0]!)
      const result = JSON.parse(await readFile(join(directory, 'result.json'), 'utf8')) as {
        notes: readonly string[]
      }
      expect(result.notes.join('\n')).toContain('run failed')
      expect((await stat(join(directory, 'trace.jsonl'))).isFile()).toBe(true)
    } finally {
      await rm(artifacts, { recursive: true, force: true })
    }
  })

  it('records token usage reported by the endpoint', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({
      choices: [{ message: { content: 'ok' }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 120, completion_tokens: 8, total_tokens: 128 },
    }), { status: 200, headers: { 'content-type': 'application/json' } })))

    const outcome = await runBenchTask({
      baseUrl: 'https://bench.test/v1',
      key: 'k',
      prompt: '只回答 ok。',
      cwd: root,
      maxSteps: 5,
    })

    expect(outcome.usage).toEqual({ calls: 1, promptTokens: 120, completionTokens: 8, totalTokens: 128 })
    expect(outcome.notes.join('\n')).toContain('token usage: total=128')
  })

  it('submits only top-level files and skips hidden or nested ones', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({
      choices: [{ message: { content: 'done' }, finish_reason: 'stop' }],
    }), { status: 200, headers: { 'content-type': 'application/json' } })))

    await writeFile(join(root, 'top.txt'), 'top')
    await mkdir(join(root, 'sub'))
    await writeFile(join(root, 'sub', 'nested.txt'), 'nested')
    await writeFile(join(root, '.hidden'), 'hidden')

    const outcome = await runBenchTask({
      baseUrl: 'https://bench.test/v1',
      key: 'k',
      prompt: '随便回答。',
      cwd: root,
      maxSteps: 5,
    })

    expect(outcome.outputs.map(output => output.path)).toEqual(['top.txt'])
  })
})
