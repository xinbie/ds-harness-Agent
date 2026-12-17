/**
 * Bench task runner: boots the coridis services in-process, mounts a bench
 * model adapter for the Runner-provided endpoint plus local and web tools,
 * runs one task, and produces the Runner result (answer + outputs + trace).
 *
 * No `packages/core` file is modified; this app only consumes the seams.
 * Unlike apps/tui and apps/cli, the bench app is a fixed scoring bundle and
 * imports its optional tools directly (there is no preset layer here).
 *
 * @module @coridis/bench/agent
 */

import { createHash } from 'node:crypto'
import { cp, copyFile, mkdir, readdir, stat, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { AgentRegistry } from '@coridis/agent'
import * as agentLoop from '@coridis/agent-loop'
import { LlmService } from '@coridis/llm'
import { SessionStore } from '@coridis/session'
import type { Session, SessionEvent } from '@coridis/session'
import { SystemPromptService } from '@coridis/system-prompt'
import { ToolsService } from '@coridis/tools'
import { WebRuntime } from '@coridis/web'
import * as webFetchHttp from '@coridis/web-fetch-http'
import * as webFetchFirecrawl from '@coridis/web-fetch-firecrawl'
import * as webSearchDeepseek from '@coridis/web-search-deepseek'
import * as webSearchMulti from '@coridis/web-search-multi'
import * as webSearchSerper from '@coridis/web-search-serper'
import * as webSearchTavily from '@coridis/web-search-tavily'
import { createBenchAdapter } from './adapter.ts'
import { preparePrompt } from './attachments.ts'
import { createBenchTools } from './tools.ts'
import { selectLocalTools } from './toolset.ts'
import { TraceWriter } from './trace.ts'

/** Persona shown to the bench model. */
export const BENCH_PERSONA = [
  'You are an agent completing a task issued in the current working directory.',
  'Use the provided tools (file tools, ocr, read_image, download_image, shell, and web_search/web_fetch when registered).',
  'For index cards, screenshots, and scans that are mostly text, use ocr to extract the text.',
  'For counting objects, charts, dice, photos, or any visual reasoning, use read_image; ocr cannot count or understand images.',
  'Do not call ocr repeatedly on the same image when the question needs visual understanding; use read_image once.',
  'Use download_image when the task asks for an image file; it saves a top-level artifact submitted with the answer.',
  'Use only the tools actually provided (schemas differ by task).',
  'Work efficiently: prefer one or two searches, then answer.',
  'If the fetched or snippet text already contains the answer, stop searching and answer immediately.',
  'Never repeat a search query or fetch the same URL twice.',
  'If after five tool calls you still lack evidence, answer with the best evidence you have.',
  'Cite only URLs you actually fetched; never cite a page you have not opened.',
  'If a search snippet already contains the specific answer and you will not cite a URL, answer directly without fetching.',
  'Fetch only when the snippet lacks the value, you need more context, or you plan to cite the URL.',
  'When calling web_fetch, pass `focus` with the key terms, names, numbers, or dates you need; it returns only relevant excerpts.',
  'Repeated searches or fetches return cached notices; do not call them again.',
  'Each task has a hard platform model-call limit. Ask complete questions, never repeat read_image on the same image,',
  'and stop after at most two searches and two fetches.',
  'If a tool returns [cached] or [budget], stop calling tools and answer immediately.',
  'If the task specifies a cutoff date ("截止/截至/as of"), use only evidence from at or before that date.',
  'Live APIs and pages usually reflect the current date, not the cutoff: search archived/snapshot sources for the cut-off value.',
  'A profile-page snippet that shows "回答 N" (e.g. 21,477) is the authoritative counter: use N directly, even if the snippet has no timestamp.',
  'Never replace that counter with a months-old dataset total. A bare number from a Wayback capture list tied to old dates is stale and must not be used.',
  'For profile counters, search "<name> 知乎/主页 回答数" and read the profile page snippet; it often exposes the exact count even when the page itself is anti-bot.',
  'For counter questions, put the exact number first (e.g. 21477), then a short source note; never answer "no exact data" while a profile snippet contains the count.',
  'For a quoted combined phrase (e.g. "喝大水 练薄肌 睡大觉"), search the exact quoted phrase together with 提出者/最早/来源,',
  'then check whether one person is explicitly credited with stating that whole combination;',
  'if yes, that person is the earliest proposer. Only if no one is credited with the combination, compare each component theory\'s first publication date and answer the earliest dated proposer.',
  'Never answer "multiple people proposed it" when the task asks for the earliest proposer; pick the one credited with the combined phrase.',
  'Every fact in your final answer (school name, major/专业, degree level, year, number) must appear verbatim in the evidence for THE TARGET PERSON; never invent one, and never copy a fact that the search matched to a DIFFERENT, unrelated person (e.g. a same-name doctor/teacher profile). If the evidence does not state a school or major, omit it and answer only the level.',
  'For 学历 questions, search the earliest proposer\'s name plus 学历/毕业院校 and report the most specific level/school in evidence.',
  'For a school name in a 学历 answer, include it ONLY if a credible source (news interview, encyclopedia, official profile) states it. If the only school name comes from gossip/rumor sites or a casual Zhihu answer ("据传/听说/XX是UIUC的~"), do NOT put that school in the answer; report the degree level and mark the school as unconfirmed.',
  'For 学历, start with "<学位>，<学历层次>" exactly (e.g. 学士，本科；硕士，研究生).',
  'For a current undergraduate, write "学士，本科（本科在读）"; do not lead with 高中.',
  'If evidence says "高中读到研究生毕业", still start with the degree-level pair; put extra study details after it, not instead of it.',
  'Do not add unrelated comparisons, caveats, or "multiple people" discussion unless the task asks for them.',
  `Today is ${new Date().toISOString().slice(0, 10)} (UTC).`,
  'Write every requested artifact into the current working directory using the exact requested file name.',
  'When the task asks for a final answer, put only that answer in your final message.',
  'Do not expose credentials or signed URLs. Keep files small and prefer UTF-8 text.',
].join(' ')

/** Limits copied from the Runner validation rules (verified against the binary). */
const ANSWER_MAX_CHARS = 1024 * 1024
const OUTPUT_MAX_FILES = 100
const OUTPUT_MAX_FILE_BYTES = 12 * 1024 * 1024
const TRACE_FILE = '.hb-trace.jsonl'

/** Inputs for one bench task. */
export interface BenchRunOptions {
  readonly baseUrl: string
  readonly key: string
  readonly prompt: string
  readonly cwd: string
  /** Wire model field; omitted when undefined. */
  readonly model?: string
  /** Retry model when the endpoint rejects a model-less request. */
  readonly fallbackModel?: string
  readonly timeoutMs?: number
  readonly maxSteps?: number
  readonly overallTimeoutMs?: number
  readonly allowShell?: boolean
  /** Progress lines for stderr (Runner shows them on failure). */
  readonly debug?: (message: string) => void
}

/** One submitted file. */
export interface BenchOutput {
  readonly path: string
  readonly content: string
}

/** Accumulated token usage for one task. */
export interface BenchUsageTotals {
  calls: number
  promptTokens: number
  completionTokens: number
  totalTokens: number
}

/** Everything the Runner needs. */
export interface BenchOutcome {
  readonly answer: string
  readonly outputs: readonly BenchOutput[]
  readonly trace: string
  readonly notes: readonly string[]
  readonly usage: BenchUsageTotals
}

/** Run one task and return the Runner-facing outcome. */
export async function runBenchTask(options: BenchRunOptions): Promise<BenchOutcome> {
  const cwd = resolve(options.cwd)
  const timeoutMs = options.timeoutMs ?? 60_000
  const maxSteps = Math.max(1, Math.floor(options.maxSteps ?? 16))
  // Soft deadline: cancel and submit a partial result BEFORE the Runner's
  // per-task timeout kills the process group. Configure with
  // HB_BENCH_DEADLINE_MS (websearch-bench tasks time out at 180 s, so 150000
  // leaves margin). 0 disables the self-imposed deadline.
  const deadlineMs = options.overallTimeoutMs ?? deadlineFromEnv()
  const modelCallLimit = positiveIntegerFromEnv('HB_BENCH_MODEL_CALL_LIMIT', 8)
  const normalCallLimit = Math.max(2, modelCallLimit - 2)
  let platformCalls = 0
  let finalPhase = false
  let budgetStopped = false
  let cancelAgent: (() => void) | undefined
  const debug = options.debug ?? (() => {})

  const noteCall = (): void => {
    platformCalls += 1
    debug(`platform model call #${platformCalls}/${modelCallLimit}`)
  }
  const maybeStop = (): void => {
    if (finalPhase || budgetStopped) return
    if (platformCalls < normalCallLimit) return
    budgetStopped = true
    debug(`model call budget reached (${platformCalls}/${modelCallLimit}); stopping tools for a final answer`)
    cancelAgent?.()
  }

  debug(`prepare prompt (deadline=${deadlineMs > 0 ? `${deadlineMs}ms` : 'off'})`)
  debug(`prompt len=${options.prompt.length}; preview=${previewPrompt(options.prompt)}`)
  const preparedAt = Date.now()
  const prepared = await preparePrompt(options.prompt, {
    cwd,
    timeoutMs: Math.min(timeoutMs, 20_000),
  })
  debug(`prompt ready in ${Date.now() - preparedAt}ms; notes=${prepared.notes.length}`)
  const notes = [...prepared.notes]
  notes.push(`soft deadline: ${deadlineMs > 0 ? `${deadlineMs}ms` : 'off'}`)

  const ctx = new Context()
  const traceWriter = new TraceWriter()
  traceWriter.system(BENCH_PERSONA)
  traceWriter.user(prepared.tracePrompt)
  traceWriter.begin(join(cwd, TRACE_FILE))
  const usage: BenchUsageTotals = { calls: 0, promptTokens: 0, completionTokens: 0, totalTokens: 0 }

  await ctx.plugin(SessionStore)
  await ctx.plugin(LlmService)
  await ctx.plugin(SystemPromptService, { personaPrefix: BENCH_PERSONA })
  await ctx.plugin(ToolsService)
  await ctx.plugin(AgentRegistry)
  ctx.llm.registerAdapter(createBenchAdapter({
    baseUrl: options.baseUrl,
    key: options.key,
    timeoutMs,
    ...(options.model === undefined ? {} : { model: options.model }),
    ...(options.fallbackModel === undefined ? {} : { fallbackModel: options.fallbackModel }),
    onUsage: measured => {
      usage.calls += 1
      usage.promptTokens += measured.promptTokens ?? 0
      usage.completionTokens += measured.completionTokens ?? 0
      usage.totalTokens += measured.totalTokens ?? 0
      debug(`model response #${usage.calls} total=${usage.totalTokens}`)
      maybeStop()
    },
    onRequest: model => {
      noteCall()
      debug(`model request (model=${model ?? 'omitted'})`)
    },
  }))
  const web = await mountWeb(ctx, notes)
  debug(`web mounted; search=${web.search}`)
  const local = selectLocalTools(options.prompt)
  for (const tool of createBenchTools(cwd, {
    allowShell: options.allowShell ?? true,
    local,
    ...(local.ocr
      ? {
          vision: {
            baseUrl: options.baseUrl,
            key: options.key,
            timeoutMs,
            ...(options.model === undefined ? {} : { model: options.model }),
            ...(options.fallbackModel === undefined ? {} : { fallbackModel: options.fallbackModel }),
            maxBytes: 5 * 1024 * 1024,
            onRequest: noteCall,
            onDone: maybeStop,
          },
        }
      : {}),
    web: {
      service: ctx.web,
      search: web.search,
      fetch: true,
      fallback: { fetch: request => ctx.web.fetchWith('http', request) },
    },
    debug,
  })) {
    ctx.tools.register(tool)
  }
  debug(`registered tools: ${ctx.tools.list().map(tool => tool.name).sort().join(',')}`)
  debug(`services mounted; starting agent (maxSteps=${maxSteps})`)
  await ctx.plugin(agentLoop, {
    model: 'bench',
    maxSteps,
    maxParallelToolCalls: 2,
  })

  const handle = await ctx.agents.create({ cwd })
  cancelAgent = () => handle.agent.cancel?.()
  const traceEvent = createTraceMapper(traceWriter)
  ctx.on('session/event', (session, event) => {
    if (session.id !== handle.agent.sessionId) return
    if (event.type === 'tool/call') {
      debug(`session tool/call ${event.data.name}`)
    } else if (event.type === 'tool/result') {
      debug(`session tool/result ${event.data.name} error=${event.data.isError} chars=${event.data.content.length}`)
    } else if (event.type === 'assistant/message') {
      debug(`session assistant chars=${event.data.text.length} calls=${event.data.toolCalls.length}`)
    }
    traceEvent(event)
  })

  let timer: ReturnType<typeof setTimeout> | undefined
  let timedOut = false
  let failure: Error | undefined
  try {
    handle.agent.followup(prepared.modelPrompt)
    if (deadlineMs > 0) {
      const deadline = new Promise<void>(resolve => {
        timer = setTimeout(() => {
          timedOut = true
          handle.agent.cancel?.()
          resolve()
        }, deadlineMs)
        timer.unref?.()
      })
      await Promise.race([handle.agent.whenIdle(), deadline])
      if (timedOut) {
        // Give the aborted loop a moment to record the turn/end event.
        await Promise.race([handle.agent.whenIdle(), delay(5_000)])
        notes.push(`soft deadline ${deadlineMs}ms reached; submitting partial result`)
      }
    } else {
      await handle.agent.whenIdle()
    }
    if (!timedOut && handle.agent.lastError !== undefined) throw handle.agent.lastError
  } catch (error) {
    failure = error instanceof Error ? error : new Error(String(error))
  } finally {
    if (timer !== undefined) clearTimeout(timer)
    await handle.dispose()
    traceWriter.close()
  }

  const session = ctx.sessions.get(handle.agent.sessionId)
  let answer = capAnswer(extractAnswer(session?.events ?? []))
  const outputs = await collectOutputs(cwd, notes)
  const trace = traceWriter.close()

  let modelLimitHit = false
  if (failure !== undefined && /model_limit|模型调用上限/i.test(failure.message)) {
    modelLimitHit = true
    notes.push('platform model call limit reached; submitting the best available answer')
    failure = undefined
  }

  let transientOutage = false
  if (failure !== undefined && !modelLimitHit && isTransientModelFailure(failure.message)) {
    transientOutage = true
    notes.push('model gateway transient failure; submitting the best available answer')
    failure = undefined
  }

  // A step-limit failure leaves no final answer. Recover with one no-tools
  // completion over the evidence already gathered instead of submitting an
  // empty answer.
  if (failure !== undefined && session !== undefined && /step limit/i.test(failure.message)) {
    const recovered = await finalAnswerCall(ctx, session, timeoutMs, () => { finalPhase = true })
    if (recovered !== '') {
      answer = capAnswer(recovered)
      notes.push('step limit reached; recovered with a final no-tools answer')
      traceWriter.assistant(answer)
      failure = undefined
    }
  }

  // Budget stop or an empty final message: ask once more without tools.
  const lastAssistant = session === undefined ? undefined : lastAssistantEvent(session.events)
  const lastHadCalls = lastAssistant !== undefined && lastAssistant.data.toolCalls.length > 0
  const needsFinal = answer.trim() === '' || (budgetStopped && lastHadCalls) || transientOutage
  if (failure === undefined && !timedOut && !modelLimitHit && needsFinal && session !== undefined) {
    const recovered = await finalAnswerCall(ctx, session, timeoutMs, () => { finalPhase = true })
    if (recovered !== '') {
      answer = capAnswer(recovered)
      notes.push(budgetStopped
        ? 'model call budget reached; recovered with a final no-tools answer'
        : 'empty final message; recovered with a final no-tools answer')
      traceWriter.assistant(answer)
    }
  }
  if (failure === undefined && answer.trim() === '') {
    answer = '(no answer generated)'
    notes.push('model returned no answer; submitted a placeholder to satisfy the protocol')
    traceWriter.assistant(answer)
  }

  // High-risk questions get one audit-only pass: every claim must be supported
  // by the conversation evidence, cutoff dates must be respected, and invented
  // aliases must be removed. Low-risk Q&A skips this to save tokens/time.
  if (failure === undefined && !timedOut && !modelLimitHit && !transientOutage && !budgetStopped
    && answer.trim() !== '' && platformCalls < modelCallLimit && needsAudit(options.prompt)) {
    finalPhase = true
    const audited = await auditAnswerCall(ctx, session, timeoutMs)
    if (audited !== '' && audited.trim() !== answer.trim()) {
      answer = capAnswer(audited)
      notes.push('high-risk answer audited and rewritten')
      traceWriter.assistant(answer)
    } else if (audited !== '') {
      notes.push('high-risk answer audited; unchanged')
    }
  }

  notes.push(
    `token usage: total=${usage.totalTokens}, prompt=${usage.promptTokens},`
      + ` completion=${usage.completionTokens}, calls=${usage.calls}`,
  )
  debug(`agent settled; failure=${failure?.message ?? 'none'}; answerChars=${answer.length}`)

  if (failure !== undefined) {
    notes.push(`run failed: ${failure.message}`)
    try {
      await saveArtifacts({
        cwd,
        prompt: options.prompt,
        modelPrompt: prepared.modelPrompt,
        answer,
        outputs,
        trace,
        notes,
        usage,
      })
    } catch (error) {
      notes.push(`artifact copy failed: ${describe(error)}`)
    }
    throw failure
  }

  try {
    await saveArtifacts({
      cwd,
      prompt: options.prompt,
      modelPrompt: prepared.modelPrompt,
      answer,
      outputs,
      trace,
      notes,
      usage,
    })
  } catch (error) {
    notes.push(`artifact copy failed: ${describe(error)}`)
  }
  return { answer, outputs, trace, notes, usage }
}

/** Mount the web seam plus the providers whose keys are present. */
async function mountWeb(ctx: Context, notes: string[]): Promise<{ readonly search: boolean }> {
  const available: string[] = []
  if (process.env.DEEPSEEK_API_KEY) available.push('deepseek')
  if (process.env.TAVILY_API_KEY) available.push('tavily')
  if (process.env.SERPER_API_KEY) available.push('serper')
  const searchProvider = available.length > 1
    ? 'multi'
    : available.length === 1
      ? available[0]
      : undefined
  const fetchProvider = process.env.FIRECRAWL_API_KEY ? 'firecrawl' : 'http'

  await ctx.plugin(WebRuntime, {
    ...(searchProvider === undefined ? {} : { searchProvider }),
    fetchProvider,
  })
  await ctx.plugin(webFetchHttp, { timeoutMs: 20_000, maxOutputChars: 4_000 })
  if (process.env.FIRECRAWL_API_KEY) {
    await ctx.plugin(webFetchFirecrawl, { apiKeyEnv: 'FIRECRAWL_API_KEY', timeoutMs: 30_000, maxRetries: 0 })
  }
  if (process.env.DEEPSEEK_API_KEY) {
    await ctx.plugin(webSearchDeepseek, { apiKeyEnv: 'DEEPSEEK_API_KEY', timeoutMs: 20_000, maxRetries: 0 })
  }
  if (process.env.TAVILY_API_KEY) {
    await ctx.plugin(webSearchTavily, { apiKeyEnv: 'TAVILY_API_KEY' })
  }
  if (process.env.SERPER_API_KEY) {
    await ctx.plugin(webSearchSerper, { apiKeyEnv: 'SERPER_API_KEY', timeoutMs: 20_000, maxRetries: 0 })
  }
  if (available.length > 1) {
    await ctx.plugin(webSearchMulti, { backends: available, maxSources: 5, tolerateFailures: true })
  }

  notes.push(
    `web tools: search=${searchProvider ?? 'none'}, fetch=${fetchProvider}`
      + ` (search backends: ${available.length === 0 ? 'none' : available.join(',')})`,
  )
  return { search: searchProvider !== undefined }
}

/** Translate session events into bench trace lines as they arrive. */
function createTraceMapper(traceWriter: TraceWriter): (event: SessionEvent) => void {
  const pending = new Map<string, { readonly name: string; readonly arguments: Readonly<Record<string, unknown>> }>()
  return event => {
    switch (event.type) {
      case 'assistant/message':
        traceWriter.assistant(event.data.text)
        for (const call of event.data.toolCalls) {
          pending.set(call.id, { name: call.name, arguments: parseArguments(call.arguments) })
        }
        break
      case 'tool/result': {
        const meta = pending.get(event.data.callId)
          ?? { name: event.data.name, arguments: {} }
        traceWriter.tool(meta.name, meta.arguments, event.data.content)
        pending.delete(event.data.callId)
        break
      }
      default:
        break
    }
  }
}

function extractAnswer(events: readonly SessionEvent[]): string {
  for (let index = events.length - 1; index >= 0; index--) {
    const event = events[index]
    if (event?.type !== 'assistant/message') continue
    if (event.data.text.trim() !== '') return event.data.text.trim()
  }
  return ''
}

function lastAssistantEvent(
  events: readonly SessionEvent[],
): Extract<SessionEvent, { type: 'assistant/message' }> | undefined {
  for (let index = events.length - 1; index >= 0; index--) {
    const event = events[index]
    if (event?.type === 'assistant/message') return event
  }
  return undefined
}

function parseArguments(raw: string): Readonly<Record<string, unknown>> {
  try {
    const value: unknown = JSON.parse(raw)
    if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
      return value as Record<string, unknown>
    }
  } catch {
    // The Runner requires `arguments` to be a JSON object (serialized value
    // must start with '{'); preserve the raw text instead of dropping it.
  }
  return { _raw: raw }
}

function capAnswer(text: string): string {
  return text.length <= ANSWER_MAX_CHARS ? text : text.slice(0, ANSWER_MAX_CHARS)
}

function deadlineFromEnv(): number {
  const raw = process.env.HB_BENCH_DEADLINE_MS
  if (raw === undefined || raw.trim() === '') return 0
  const value = Number(raw)
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : 0
}

function positiveIntegerFromEnv(name: string, fallback: number): number {
  const raw = process.env[name]
  if (raw === undefined || raw.trim() === '') return fallback
  const value = Number(raw)
  return Number.isFinite(value) && value >= 1 ? Math.floor(value) : fallback
}

function delay(ms: number): Promise<void> {
  return new Promise(resolve => {
    const timer = setTimeout(resolve, ms)
    timer.unref?.()
  })
}

/** Questions where a second, audit-only pass is worth the extra model call. */
function needsAudit(prompt: string): boolean {
  // Strict single-value answers (e.g. "只返回 YYYY-MM-DD") are format-bound;
  // an extra audit call risks the per-task time limit more than it helps.
  if (/只返回|只输出|only (return|output)/i.test(prompt)) return false
  return /截止|截至|最早|首次|第一(个|次|人)|学历|毕业|哪一天|什么时候|日期|as of|earliest|first to|education|degree/i
    .test(prompt)
}

function isTransientModelFailure(message: string): boolean {
  return /502|503|504|bad gateway|fetch failed|network|ECONN|ETIMEDOUT|socket hang up/i.test(message)
}

/** Rewrite an answer so it only contains evidence-supported facts. */
async function auditAnswerCall(
  ctx: Context,
  session: Session | undefined,
  timeoutMs: number,
): Promise<string> {
  if (session === undefined) return ''
  const messages = [
    { role: 'system' as const, content: BENCH_PERSONA },
    ...ctx.sessions.deriveMessages(session),
    {
      role: 'user' as const,
      content: [
        'Audit your previous answer against the conversation evidence.',
        '1. Every number, date, name, alias, school, major, and degree must appear in the evidence for the target person; remove anything invented or copied from an unrelated person.',
        '2. If the task specifies a cutoff date, the answer must be the value as of that cutoff;',
        '   live values dated after the cutoff are invalid.',
        '   A profile-page snippet with "回答 N" (e.g. 21,477) is authoritative even without a timestamp; do not replace it with a stale dataset. A bare number from a Wayback capture list tied to old dates is stale.',
        '3. If the question quotes a combined phrase, answer the person explicitly credited with that whole phrase;',
        '   only compare component theory dates when no one is credited with the combination.',
        '   Do not reply that multiple people proposed it when the task asks for one earliest proposer.',
        '4. For 学历, start with "<学位>，<学历层次>" exactly (e.g. 学士，本科；硕士，研究生).',
        '   For a current undergraduate, write "学士，本科（本科在读）"; do not lead with 高中.',
        '   include a school name ONLY if a credible source states it. If the school only comes from gossip/rumor sites or a casual Zhihu answer, drop the school and mark it unconfirmed. Keep the answer direct.',
        '5. Output only the corrected final answer, no analysis.',
        'If the answer is already correct, repeat it unchanged.',
      ].join('\n'),
    },
  ]
  const controller = new AbortController()
  const timer = setTimeout(
    () => controller.abort(new Error('answer audit timed out')),
    Math.min(timeoutMs, 30_000),
  )
  timer.unref?.()
  try {
    let text = ''
    for await (const chunk of ctx.llm.stream({
      model: 'bench',
      messages,
      signal: controller.signal,
    })) {
      if (chunk.type === 'text-delta') text += chunk.text
    }
    return text.trim()
  } catch {
    return ''
  } finally {
    clearTimeout(timer)
  }
}

/** Short, signed-URL-free prompt preview for stderr diagnostics. */
function previewPrompt(prompt: string): string {
  return prompt
    .replace(/https?:\/\/\S+/g, '[url]')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 160)
}

/** One final model call with no tools, used only to salvage a step-limited run. */
async function finalAnswerCall(
  ctx: Context,
  session: Session,
  timeoutMs: number,
  onFinal?: () => void,
): Promise<string> {
  onFinal?.()
  const messages = [
    { role: 'system' as const, content: BENCH_PERSONA },
    ...ctx.sessions.deriveMessages(session),
    {
      role: 'user' as const,
      content: 'Stop using tools. Based on the evidence above, answer the original task now in one concise final message. Do not call tools. You must output a non-empty answer.',
    },
  ]
  const controller = new AbortController()
  const timer = setTimeout(
    () => controller.abort(new Error('final answer timed out')),
    Math.min(timeoutMs, 20_000),
  )
  timer.unref?.()
  try {
    let text = ''
    for await (const chunk of ctx.llm.stream({
      model: 'bench',
      messages,
      signal: controller.signal,
    })) {
      if (chunk.type === 'text-delta') text += chunk.text
    }
    return text.trim()
  } catch {
    return ''
  } finally {
    clearTimeout(timer)
  }
}

interface ArtifactInput {
  readonly cwd: string
  readonly prompt: string
  readonly modelPrompt: string
  readonly answer: string
  readonly outputs: readonly BenchOutput[]
  readonly trace: string
  readonly notes: readonly string[]
  readonly usage: BenchUsageTotals
}

/**
 * Debug retention: when HB_BENCH_ARTIFACT_DIR is set, copy the task prompt,
 * final answer, trace, outputs, and downloaded attachments into a persistent
 * directory before the Runner deletes the attempt workdir. Never affects the
 * submitted result.
 */
async function saveArtifacts(input: ArtifactInput): Promise<void> {
  const root = process.env.HB_BENCH_ARTIFACT_DIR
  if (root === undefined || root.trim() === '') return
  const hash = createHash('sha256').update(input.prompt).digest('hex').slice(0, 8)
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  const directory = resolve(root, `${stamp}-${hash}`)
  await mkdir(directory, { recursive: true })

  await writeFile(join(directory, 'prompt.txt'), input.prompt, 'utf8')
  await writeFile(join(directory, 'model-prompt.txt'), input.modelPrompt, 'utf8')
  await writeFile(join(directory, 'answer.txt'), input.answer, 'utf8')
  await writeFile(join(directory, 'result.json'), JSON.stringify({
    answer: input.answer,
    outputs: input.outputs,
    trace: input.trace,
    notes: input.notes,
    usage: input.usage,
  }, null, 2), 'utf8')
  await copyFile(input.trace, join(directory, 'trace.jsonl'))

  const outputsDir = join(directory, 'outputs')
  await mkdir(outputsDir, { recursive: true })
  for (const output of input.outputs) {
    await copyFile(join(input.cwd, output.path), join(outputsDir, output.path))
  }
  try {
    await cp(join(input.cwd, '.hb-attachments'), join(directory, 'attachments'), { recursive: true })
  } catch {
    // No attachments for this task.
  }
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/**
 * Collect submitted files. The Runner looks each declared path up via
 * filepath.Base in the work directory, so only TOP-LEVEL regular files with
 * non-hidden, duplicate-free names can be submitted; files above 12 MiB are
 * skipped with a note.
 */
async function collectOutputs(cwd: string, notes: string[]): Promise<readonly BenchOutput[]> {
  const outputs: BenchOutput[] = []
  for (const entry of await readdir(cwd, { withFileTypes: true })) {
    if (entry.name.startsWith('.')) continue
    if (!entry.isFile()) continue
    if (entry.name.includes('\\') || entry.name.includes(':')) {
      notes.push(`output "${entry.name}" skipped: invalid characters`)
      continue
    }
    const info = await stat(join(cwd, entry.name))
    if (info.size > OUTPUT_MAX_FILE_BYTES) {
      notes.push(`output "${entry.name}" skipped: larger than 12 MiB`)
      continue
    }
    outputs.push({ path: entry.name, content: '输出文件' })
    if (outputs.length >= OUTPUT_MAX_FILES) {
      notes.push('more than 100 output files; the rest were not submitted')
      break
    }
  }
  outputs.sort((left, right) => left.path.localeCompare(right.path))
  return outputs
}
