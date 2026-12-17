#!/usr/bin/env node
/**
 * harness-bench agent entry. The Runner starts this executable with exactly:
 *
 *   <agent> --baseurl <url> --key <key> prompt "<prompt>"
 *
 * It runs one task, then prints logs (outside the markers), one
 * `<hb_result>…</hb_result>` block with the answer/outputs/trace JSON, and
 * exits 0 on success or non-zero on failure. The credential never appears in
 * stdout, stderr, or the trace.
 *
 * @module @coridis/bench/bin
 */

import { runBenchTask } from './agent.ts'
import { parseArgs, UsageError } from './args.ts'

async function main(): Promise<void> {
  let key = ''
  try {
    const args = parseArgs(process.argv.slice(2))
    key = args.key
    const debug = (message: string): void => {
      process.stderr.write(`[hb] ${scrub(message, key)}\n`)
    }
    debug(`start cwd=${process.cwd()}`)
    debug(`env keys=${Object.keys(process.env)
      .filter(name => /BENCH|HARNESS|PROXY|PREFLIGHT|TIMEOUT|NODE_EXTRA/i.test(name))
      .sort()
      .join(',') || 'none'}`)
    const outcome = await runBenchTask({
      baseUrl: args.baseUrl,
      key: args.key,
      prompt: args.prompt,
      cwd: process.cwd(),
      fallbackModel: process.env.HB_BENCH_MODEL?.trim() || 'deepseek-chat',
      debug,
    })

    for (const note of outcome.notes) {
      process.stdout.write(`[hb] ${scrub(note, key)}\n`)
    }
    const result = {
      answer: scrub(outcome.answer, key),
      outputs: outcome.outputs.map(output => ({
        path: scrub(output.path, key),
        content: scrub(output.content, key),
      })),
      trace: scrub(outcome.trace, key),
    }
    // One marker pair, one compact JSON object between them; nothing after.
    process.stdout.write('<hb_result>\n')
    process.stdout.write(`${JSON.stringify(result)}\n`)
    process.stdout.write('</hb_result>\n')
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    const scrubbed = scrub(message, key)
    // The Runner discards stderr, so mirror diagnostics to stdout too
    // (outside the markers, which the Runner ignores).
    process.stdout.write(`[hb] ${scrubbed}\n`)
    process.stderr.write(`[hb] ${scrubbed}\n`)
    if (error instanceof UsageError) {
      process.exitCode = 2
      return
    }
    process.exitCode = 1
  }
}

/** Replace every occurrence of the credential in outgoing text. */
function scrub(text: string, key: string): string {
  return key === '' ? text : text.split(key).join('***')
}

await main()
