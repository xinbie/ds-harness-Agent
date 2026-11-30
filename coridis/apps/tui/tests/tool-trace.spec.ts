import { Context } from '@deepseek-ai/cordis'
import { describe, expect, it } from 'vitest'
import { AgentRegistry } from '@coridis/agent'
import type { Agent } from '@coridis/agent'
import * as agentLoop from '@coridis/agent-loop'
import { LlmService } from '@coridis/llm'
import type { LlmAdapter, StreamChunk } from '@coridis/llm'
import { SessionStore } from '@coridis/session'
import { SystemPromptService } from '@coridis/system-prompt'
import { ToolsService } from '@coridis/tools'
import { WebRuntime } from '@coridis/web'
import type { WebSearchResult } from '@coridis/web'
import * as toolWeb from '@coridis/tool-web'
import type { TuiRun } from '@coridis/tui'
import { sessionHistory } from '../src/bindings/session-events.ts'
import { runLoop } from '../src/loop.ts'
import { initialState } from '../src/model/app-state.ts'
import type { Terminal, TerminalSize } from '../src/terminal.ts'
import { drawState } from '../src/views/index.ts'

class FakeTerminal {
  size: TerminalSize = { width: 80, height: 24 }
  output = ''
  private readonly data = new Set<(chunk: string) => void>()

  start(): void {}
  stop(): void {}
  write(text: string): void { this.output += text }
  onData(listener: (chunk: string) => void): () => void {
    this.data.add(listener)
    return () => this.data.delete(listener)
  }
  onResize(): () => void { return () => {} }
  emit(chunk: string): void {
    for (const listener of this.data) listener(chunk)
  }
}

function plain(text: string): string {
  return text.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '')
}

async function mount(result: WebSearchResult): Promise<{
  ctx: Context
  agent: Agent
  run: TuiRun
}> {
  let calls = 0
  const adapter: LlmAdapter = {
    id: 'fake',
    models: ['fake-model'],
    async *stream(): AsyncGenerator<StreamChunk> {
      calls += 1
      if (calls === 1) {
        yield {
          type: 'tool-call',
          call: {
            type: 'tool-call',
            id: 'call-1',
            name: 'web_search',
            arguments: '{"query":"cordis"}',
          },
        }
        yield { type: 'finish', reason: 'tool-calls' }
        return
      }
      yield { type: 'text-delta', text: 'Here is the answer.' }
      yield { type: 'finish', reason: 'stop' }
    },
  }

  const ctx = new Context()
  await ctx.plugin(SessionStore)
  await ctx.plugin(LlmService)
  await ctx.plugin(SystemPromptService)
  await ctx.plugin(ToolsService)
  await ctx.plugin(AgentRegistry)
  ctx.llm.registerAdapter(adapter)
  await ctx.plugin(WebRuntime)
  ctx.web.registerSearchProvider({
    id: 'fake-search',
    async search() {
      return result
    },
  })
  await ctx.plugin(toolWeb, { search: true, fetch: false })
  await ctx.plugin(agentLoop, { model: 'fake-model', maxSteps: 2 })

  const handle = await ctx.agents.create()
  const run: TuiRun = {
    agent: handle.agent,
    sessionId: handle.agent.sessionId,
    async submit(task: string): Promise<void> {
      handle.agent.followup(task)
      await handle.agent.whenIdle()
    },
    dispose: () => handle.dispose(),
  }
  return { ctx, agent: handle.agent, run }
}

async function runSearch(result: WebSearchResult): Promise<{
  output: string
  screen: string
  resultContent: string
}> {
  const { ctx, agent, run } = await mount(result)
  const terminal = new FakeTerminal()
  const loop = runLoop({
    ctx,
    run,
    terminal: terminal as unknown as Terminal,
    state: initialState({ workspace: '/w', model: 'fake-model', colorMode: 'mono' }),
  })

  terminal.emit('search\r')
  await agent.whenIdle()
  await Promise.resolve()
  const output = plain(terminal.output)
  const session = ctx.sessions.get(run.sessionId)
  if (session === undefined) throw new Error('missing session')
  const resultEvent = session.events.find(event => event.type === 'tool/result')
  const resultContent = resultEvent?.type === 'tool/result' ? resultEvent.data.content : ''
  const screen = drawState(80, 32, initialState({
    workspace: '/w',
    model: 'fake-model',
    colorMode: 'mono',
    entries: sessionHistory(session),
  })).toLines().join('\n')

  terminal.emit('\x04')
  await loop
  await run.dispose()
  return { output, screen, resultContent }
}

describe('web_search trace', () => {
  it('shows the call and result for a short search', async () => {
    const { output, screen } = await runSearch({
      sources: [{
        title: 'Cordis docs',
        url: 'https://cordis.example/docs',
        summary: 'Cordis documentation.',
      }],
    })

    expect(output).toContain('▸ web_search {"query":"cordis"}')
    expect(output).toContain('▸ web_search → 1. Cordis docs')
    expect(screen).toContain('▸ web_search {"query":"cordis"}')
    expect(screen).toContain('▸ web_search → 1. Cordis docs')
  })

  it('keeps the call visible when the search result is long', async () => {
    const { screen, resultContent } = await runSearch({
      sources: Array.from({ length: 20 }, (_, index) => ({
        title: `Result ${index}`,
        url: `https://example.com/${index}`,
        summary: `${index}: ${'detail '.repeat(80)}`,
      })),
    })

    expect(screen).toContain('▸ web_search {"query":"cordis"}')
    expect(screen).toContain('…')
    expect(resultContent).toContain('20. Result 19')
    expect(resultContent.length).toBeGreaterThan(5_000)
  })
})
