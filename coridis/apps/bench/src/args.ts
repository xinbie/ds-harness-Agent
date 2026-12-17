/**
 * argv parsing for the harness-bench Runner protocol.
 *
 * The Runner starts the agent with exactly six arguments:
 *
 *   <agent> --baseurl <url> --key <key> prompt "<prompt>"
 *
 * @module @coridis/bench/args
 */

/** Parsed Runner invocation. */
export interface BenchArgs {
  readonly baseUrl: string
  readonly key: string
  readonly prompt: string
}

/** The invocation does not match the fixed protocol shape. */
export class UsageError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'UsageError'
  }
}

/** Parse the six fixed Runner arguments. */
export function parseArgs(argv: readonly string[]): BenchArgs {
  if (
    argv.length !== 6
    || argv[0] !== '--baseurl'
    || argv[2] !== '--key'
    || argv[4] !== 'prompt'
  ) {
    throw new UsageError(
      'usage: <agent> --baseurl <model-url> --key <credential> prompt "<full prompt>"',
    )
  }
  const baseUrl = argv[1]
  const key = argv[3]
  const prompt = argv[5]
  if (baseUrl === undefined || baseUrl === '') {
    throw new UsageError('--baseurl must be a non-empty URL')
  }
  if (key === undefined || key === '') {
    throw new UsageError('--key must be a non-empty credential')
  }
  if (prompt === undefined || prompt === '') {
    throw new UsageError('prompt must be a non-empty string')
  }
  return { baseUrl, key, prompt }
}
