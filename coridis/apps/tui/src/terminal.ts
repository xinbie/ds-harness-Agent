/**
 * Thin raw-terminal wrapper. It owns alt-screen/cursor state and turns Node
 * streams into the event surface the loop consumes.
 *
 * @module @coridis/tui-app/terminal
 */

import {
  CLEAR_SCREEN,
  DISABLE_MOUSE,
  ENABLE_MOUSE,
  ENTER_ALT_SCREEN,
  HIDE_CURSOR,
  LEAVE_ALT_SCREEN,
  SHOW_CURSOR,
} from '@coridis/tui-render'
import type { ReadStream, WriteStream } from 'node:tty'

/** Terminal dimensions in cells. */
export interface TerminalSize {
  readonly width: number
  readonly height: number
}

type DataListener = (chunk: string) => void
type ResizeListener = (size: TerminalSize) => void

/** Owns raw mode and terminal lifecycle for one interactive session. */
export class Terminal {
  private started = false
  private readonly dataListeners = new Set<DataListener>()
  private readonly resizeListeners = new Set<ResizeListener>()

  constructor(
    private readonly input: ReadStream = process.stdin as ReadStream,
    private readonly output: WriteStream = process.stdout as WriteStream,
  ) {}

  /** Current size, with a conservative fallback for non-TTY streams. */
  get size(): TerminalSize {
    return {
      width: Math.max(20, this.output.columns ?? 80),
      height: Math.max(6, this.output.rows ?? 24),
    }
  }

  /** Enter raw mode plus the alternate screen. */
  start(): void {
    if (this.started) return
    this.started = true
    this.input.setEncoding('utf8')
    if (this.input.isTTY) this.input.setRawMode(true)
    this.input.resume()
    this.input.on('data', this.handleData)
    this.output.on('resize', this.handleResize)
    const mouse = this.input.isTTY ? ENABLE_MOUSE : ''
    this.write(`${ENTER_ALT_SCREEN}${mouse}${HIDE_CURSOR}${CLEAR_SCREEN}`)
  }

  /** Restore the terminal. Safe to call more than once. */
  stop(): void {
    if (!this.started) return
    this.started = false
    this.input.off('data', this.handleData)
    this.output.off('resize', this.handleResize)
    if (this.input.isTTY) this.input.setRawMode(false)
    const mouse = this.input.isTTY ? DISABLE_MOUSE : ''
    this.write(`${mouse}${SHOW_CURSOR}${LEAVE_ALT_SCREEN}`)
    this.input.pause()
  }

  /** Write already-encoded output. */
  write(text: string): void {
    this.output.write(text)
  }

  /** Subscribe to decoded input; returns a disposer. */
  onData(listener: DataListener): () => void {
    this.dataListeners.add(listener)
    return () => this.dataListeners.delete(listener)
  }

  /** Subscribe to terminal resizes; returns a disposer. */
  onResize(listener: ResizeListener): () => void {
    this.resizeListeners.add(listener)
    return () => this.resizeListeners.delete(listener)
  }

  private readonly handleData = (chunk: string | Buffer): void => {
    const text = typeof chunk === 'string' ? chunk : chunk.toString('utf8')
    for (const listener of this.dataListeners) listener(text)
  }

  private readonly handleResize = (): void => {
    const size = this.size
    for (const listener of this.resizeListeners) listener(size)
  }
}
