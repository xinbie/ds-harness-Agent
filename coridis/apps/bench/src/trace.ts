/**
 * Bench trace writer. Produces the Runner-validated JSONL file:
 *
 * - one complete JSON object per line, NO trailing newline (the Runner splits
 *   on '\n' and an empty trailing line is an error);
 * - `seq` counts from 0 without gaps (the Runner checks seq == index);
 * - `turn` is 0 for the leading system line and 1 afterwards;
 * - `time` is Unix epoch milliseconds; optional `end_time` is clamped to >= time;
 * - tool lines carry `name`, an object `arguments` (serialized, must start
 *   with '{'), and a string `result` — no `content` key;
 * - the file is appended incrementally so a Runner SIGKILL leaves a valid
 *   prefix, and stays under the 4 MiB cap.
 *
 * @module @coridis/bench/trace
 */

import { appendFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

const TRACE_MAX_BYTES = 4 * 1024 * 1024
const FIELD_MAX_CHARS = 200_000

type TraceRole = 'system' | 'user' | 'context' | 'assistant' | 'tool'

/** One trace line as validated by the Runner. */
export interface TraceLine {
  readonly seq: number
  readonly turn: number
  readonly time: number
  readonly role: TraceRole
  readonly content?: string
  readonly name?: string
  readonly arguments?: Readonly<Record<string, unknown>>
  readonly result?: string
  readonly end_time?: number
}

/** Appends lines with continuous seq and turn numbering, streaming to disk. */
export class TraceWriter {
  private readonly lines: TraceLine[] = []
  private readonly now: () => number
  private seq = 0
  private target: string | undefined
  private bytes = 0
  private overflowed = false
  private written = 0

  constructor(now: () => number = Date.now) {
    this.now = now
  }

  system(content: string): void {
    this.push({ turn: 0, role: 'system', content })
  }

  user(content: string): void {
    this.push({ turn: 1, role: 'user', content })
  }

  assistant(content: string): void {
    this.push({ turn: 1, role: 'assistant', content })
  }

  tool(name: string, args: Readonly<Record<string, unknown>>, result: string): void {
    this.push({
      turn: 1,
      role: 'tool',
      name,
      arguments: args,
      result,
      end_time: this.now(),
    })
  }

  /** Start streaming the file; later lines are appended as they are added. */
  begin(path: string): void {
    this.target = resolve(path)
    writeFileSync(this.target, '')
    this.bytes = 0
    this.flush()
  }

  /** Flush buffered lines and return the absolute trace path. */
  close(): string {
    this.flush()
    if (this.target === undefined) throw new Error('trace writer was never opened')
    return this.target
  }

  private push(partial: Omit<TraceLine, 'seq' | 'time' | 'end_time'> & { readonly end_time?: number }): void {
    const time = this.now()
    this.lines.push({
      ...partial,
      seq: this.seq,
      time,
      ...(partial.end_time === undefined ? {} : { end_time: Math.max(partial.end_time, time) }),
    })
    this.seq++
    this.flush()
  }

  /** Append every line not yet written, staying under the Runner byte cap. */
  private flush(): void {
    if (this.target === undefined) return
    while (this.written < this.lines.length) {
      if (this.overflowed) {
        this.written = this.lines.length
        break
      }
      const line = this.lines[this.written]!
      const body = this.renderLine(line)
      const bodyBytes = Buffer.byteLength(body, 'utf8')
      if (this.bytes + bodyBytes + 1 > TRACE_MAX_BYTES) {
        this.overflowed = true
        const notice = this.renderLine({
          seq: line.seq,
          turn: 1,
          time: line.time,
          role: 'system',
          content: 'trace truncated by agent: size limit',
        })
        appendFileSync(this.target, this.bytes === 0 ? notice : `\n${notice}`)
        this.written = this.lines.length
        break
      }
      appendFileSync(this.target, this.bytes === 0 ? body : `\n${body}`)
      this.bytes += this.bytes === 0 ? bodyBytes : bodyBytes + 1
      this.written++
    }
  }

  private renderLine(line: TraceLine): string {
    return JSON.stringify({
      seq: line.seq,
      turn: line.turn,
      time: line.time,
      role: line.role,
      ...(line.content === undefined ? {} : { content: truncate(line.content, FIELD_MAX_CHARS) }),
      ...(line.name === undefined ? {} : { name: line.name }),
      ...(line.arguments === undefined ? {} : { arguments: line.arguments }),
      ...(line.result === undefined ? {} : { result: truncate(line.result, FIELD_MAX_CHARS) }),
      ...(line.end_time === undefined ? {} : { end_time: line.end_time }),
    })
  }
}

function truncate(text: string, maxChars: number): string {
  return text.length <= maxChars ? text : `${text.slice(0, maxChars)}…`
}
