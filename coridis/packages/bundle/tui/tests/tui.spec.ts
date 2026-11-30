import { Context } from '@deepseek-ai/cordis'
import { describe, expect, it } from 'vitest'
import { AgentRegistry } from '@coridis/agent'
import * as agentLoop from '@coridis/agent-loop'
import { LlmService } from '@coridis/llm'
import type { LlmAdapter, StreamChunk } from '@coridis/llm'
import { SessionStore } from '@coridis/session'
import { SystemPromptService } from '@coridis/system-prompt'
import { ToolsService } from '@coridis/tools'
import type { ToolDefinition } from '@coridis/tools'
import * as tui from '../src/index.ts'
import * as startup from '../src/startup.ts'

async function mount(options: {
  chunks?: readonly StreamChunk[]
  respond?: (call: number) => readonly StreamChunk[]
  tools?: readonly ToolDefinition[]
  fail?: boolean
  workspace?: string
} = {}): Promise<Context> {
  const ctx = new Context()
  let calls = 0
  const adapter: LlmAdapter = {
    id: 'fake',
    models: ['fake-model'],
    async *stream() {
      if (options.fail === true) throw new Error('model failed')
      calls++
      const chunks = options.respond?.(calls)
        ?? options.chunks
        ?? [
          { type: 'text-delta', text: 'answer' },
          { type: 'finish', reason: 'stop' },
        ]
      for (const chunk of chunks) yield chunk
    },
  }

  await ctx.plugin(SessionStore)
  await ctx.plugin(LlmService)
  await ctx.plugin(SystemPromptService)
  await ctx.plugin(ToolsService)
  await ctx.plugin(AgentRegistry)
  ctx.llm.registerAdapter(adapter)
  for (const tool of options.tools ?? []) ctx.tools.register(tool)
  await ctx.plugin(agentLoop, { model: 'fake-model', maxSteps: 2 })
  await ctx.plugin(startup, {
    workspace: options.workspace ?? '/workspace/bidding',
    model: 'fake-model',
  })
  await ctx.plugin(tui)
  return ctx
}

describe('tui runner', () => {
  it('creates one agent and publishes the run handle', async () => {
    const ctx = await mount()
    expect(ctx.tuiStartup.workspace).toBe('/workspace/bidding')
    expect(ctx.tuiStartup.model).toBe('fake-model')
    expect(ctx.tuiRun.agent.status).toBe('idle')
    expect(ctx.agents.list()).toHaveLength(1)

    await ctx.tuiRun.submit('say hi')

    const session = ctx.sessions.get(ctx.tuiRun.sessionId)
    expect(session?.events.map(event => event.type)).toContain('assistant/message')
    expect(ctx.tuiRun.agent.lastError).toBeUndefined()
    await ctx.tuiRun.dispose()
  })

  it('executes a registered tool during a submitted turn', async () => {
    const echo: ToolDefinition = {
      name: 'echo',
      description: 'Echo a value.',
      parameters: {
        type: 'object',
        properties: { value: { type: 'string' } },
        required: ['value'],
      },
      async execute(args) {
        return { content: [{ type: 'text', text: `echo:${String(args.value)}` }] }
      },
    }
    const ctx = await mount({
      tools: [echo],
      respond: call => call === 1
        ? [
            {
              type: 'tool-call',
              call: {
                type: 'tool-call',
                id: 'call-1',
                name: 'echo',
                arguments: '{"value":"hi"}',
              },
            },
            { type: 'finish', reason: 'tool-calls' },
          ]
        : [
            { type: 'text-delta', text: 'done' },
            { type: 'finish', reason: 'stop' },
          ],
    })

    await ctx.tuiRun.submit('echo hi')

    const session = ctx.sessions.get(ctx.tuiRun.sessionId)
    const events = session?.events ?? []
    expect(events.map(event => event.type)).toContain('tool/call')
    expect(events.map(event => event.type)).toContain('tool/result')
    const result = events.find(event => event.type === 'tool/result')
    if (result?.type === 'tool/result') {
      expect(result.data.name).toBe('echo')
      expect(result.data.content).toBe('echo:hi')
      expect(result.data.isError).toBe(false)
    }
    expect(ctx.tuiRun.agent.lastError).toBeUndefined()
    await ctx.tuiRun.dispose()
  })

  it('surfaces a model failure through the session log', async () => {
    const ctx = await mount({ fail: true })
    await ctx.tuiRun.submit('fail')

    const session = ctx.sessions.get(ctx.tuiRun.sessionId)
    const error = session?.events.find(event => event.type === 'run/error')
    expect(error?.type).toBe('run/error')
    if (error?.type === 'run/error') {
      expect(error.data.message).toBe('model failed')
    }
    await ctx.tuiRun.dispose()
  })
})
