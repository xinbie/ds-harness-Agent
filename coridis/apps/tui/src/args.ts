/**
 * `coridis-tui` argument vocabulary. Unlike the headless CLI there is no
 * required task: the app is interactive. A positional string is used as the
 * initial composer contents.
 *
 * @module @coridis/tui-app/args
 */

import type { ColorMode } from '@coridis/tui-theme'

/** `auto` asks the terminal detector; the rest force a mode. */
export type ColorChoice = 'auto' | ColorMode

/** One interactive invocation. */
export interface RunInvocation {
  readonly mode: 'run'
  readonly profile: string
  readonly preset: string
  readonly patches: readonly string[]
  readonly model?: string
  readonly workspace?: string
  readonly sessionId?: string
  readonly color: ColorChoice
  readonly unicode: boolean
  readonly initialPrompt?: string
}

/** Static invocations. */
export type Invocation = RunInvocation | { readonly mode: 'help' } | { readonly mode: 'version' }

/** A user-facing command-line error, rendered without a stack trace. */
export class UsageError extends Error {
  override readonly name = 'UsageError'
}

const HELP_FLAGS = new Set(['-h', '--help'])
const VERSION_FLAGS = new Set(['-v', '--version'])
const COLOR_VALUES = new Set<ColorChoice>(['auto', 'truecolor', '256', 'mono'])

/** Parse interactive options. */
export function parseArgs(argv: readonly string[]): Invocation {
  if (argv.some(argument => HELP_FLAGS.has(argument))) return { mode: 'help' }
  if (argv.some(argument => VERSION_FLAGS.has(argument))) return { mode: 'version' }

  let profile = 'tui'
  let preset = 'standard'
  let color: ColorChoice = 'auto'
  let unicode = true
  let model: string | undefined
  let workspace: string | undefined
  let sessionId: string | undefined
  const patches: string[] = []
  const positional: string[] = []

  for (let index = 0; index < argv.length; index++) {
    const argument = argv[index]
    if (argument === undefined) continue

    if (argument === '--') {
      positional.push(...argv.slice(index + 1))
      break
    }
    if (argument === '--no-color') {
      color = 'mono'
      continue
    }
    if (argument === '--ascii') {
      unicode = false
      continue
    }
    if (argument === '--profile' || argument.startsWith('--profile=')) {
      const read = readValue(argument, '--profile', argv, index)
      profile = read.value
      index = read.index
      continue
    }
    if (argument === '--preset' || argument.startsWith('--preset=')) {
      const read = readValue(argument, '--preset', argv, index)
      preset = read.value
      index = read.index
      continue
    }
    if (argument === '--patch' || argument.startsWith('--patch=')) {
      const read = readValue(argument, '--patch', argv, index)
      patches.push(read.value)
      index = read.index
      continue
    }
    if (argument === '--model' || argument.startsWith('--model=')) {
      const read = readValue(argument, '--model', argv, index)
      model = read.value
      index = read.index
      continue
    }
    if (
      argument === '--workspace'
      || argument.startsWith('--workspace=')
      || argument === '--cwd'
      || argument.startsWith('--cwd=')
    ) {
      const flag = argument.startsWith('--cwd') ? '--cwd' : '--workspace'
      const read = readValue(argument, flag, argv, index)
      workspace = read.value
      index = read.index
      continue
    }
    if (argument === '--session' || argument.startsWith('--session=')) {
      const read = readValue(argument, '--session', argv, index)
      sessionId = read.value
      index = read.index
      continue
    }
    if (argument === '--color' || argument.startsWith('--color=')) {
      const read = readValue(argument, '--color', argv, index)
      if (!COLOR_VALUES.has(read.value as ColorChoice)) {
        throw new UsageError(`--color must be auto, truecolor, 256, or mono (got "${read.value}")`)
      }
      color = read.value as ColorChoice
      index = read.index
      continue
    }
    if (argument.startsWith('-')) {
      throw new UsageError(`unknown option: ${argument}`)
    }
    positional.push(argument)
  }

  const initialPrompt = positional.join(' ').trim()
  return {
    mode: 'run',
    profile,
    preset,
    patches,
    color,
    unicode,
    ...(model === undefined ? {} : { model }),
    ...(workspace === undefined ? {} : { workspace }),
    ...(sessionId === undefined ? {} : { sessionId }),
    ...(initialPrompt === '' ? {} : { initialPrompt }),
  }
}

function readValue(
  argument: string,
  flag: string,
  argv: readonly string[],
  index: number,
): { readonly value: string; readonly index: number } {
  if (argument === flag) {
    const value = argv[index + 1]
    if (value === undefined || value === '') {
      throw new UsageError(`${flag} requires a value`)
    }
    return { value, index: index + 1 }
  }
  const value = argument.slice(flag.length + 1)
  if (value === '') throw new UsageError(`${flag} requires a value`)
  return { value, index }
}
