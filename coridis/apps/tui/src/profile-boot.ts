/**
 * Boot the TUI profile, inject the app's startup overrides, and return the
 * live `ctx.tuiRun` handle. Mirrors the headless CLI's profile resolution.
 *
 * @module @coridis/tui-app/profile-boot
 */

import { access } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  bootProfile,
  presetLayer,
  presetPath,
  readPreset,
  StartupError,
} from '@coridis/app-boot'
import type { PatchLayer, PatchUpdate } from '@coridis/app-boot'
import type { Context } from '@deepseek-ai/cordis'
import type { TuiRun } from '@coridis/tui'
import type {} from '@coridis/tui/startup'
import { UsageError } from './args.ts'

/** Inputs for one interactive launch. */
export interface BootTuiOptions {
  readonly profile: string
  readonly preset: string
  readonly patches: readonly string[]
  readonly model?: string
  readonly workspace?: string
  readonly sessionId?: string
}

/** A booted profile plus the run handle the app drives. */
export interface BootedTui {
  readonly ctx: Context
  readonly run: TuiRun
  dispose(): Promise<void>
}

/** Boot the profile and wait for its agent runner. */
export async function bootTui(options: BootTuiOptions): Promise<BootedTui> {
  const profileDir = await resolveProfileDir(options.profile)
  const presetDir = await resolvePresetDir(options.preset)
  const preset = await readPreset(presetPath(presetDir, options.preset), options.preset)
  const startup: Record<string, unknown> = {}
  if (options.workspace !== undefined) startup.workspace = options.workspace
  if (options.model !== undefined) startup.model = options.model
  if (options.sessionId !== undefined) startup.sessionId = options.sessionId

  const updates: PatchUpdate[] = []
  if (Object.keys(startup).length > 0) {
    updates.push({ id: 'tui-startup', config: startup })
  }
  if (options.model !== undefined) {
    updates.push({
      id: 'agent-loop',
      config: {
        model: options.model,
        maxSteps: 24,
        maxParallelToolCalls: 4,
      },
    })
  }

  const layers: PatchLayer[] = updates.length === 0 ? [] : [{ updates }]
  const booted = await bootProfile({
    profileDir,
    presetLayers: [presetLayer(preset)],
    patches: options.patches,
    resolveFrom: fileURLToPath(new URL('../package.json', import.meta.url)),
    layers,
  })

  const run: TuiRun | undefined = booted.ctx.tuiRun
  if (run === undefined) {
    await booted.dispose()
    throw new StartupError('profile did not mount the TUI bundle')
  }
  return { ctx: booted.ctx, run, dispose: () => booted.dispose() }
}

async function resolveProfileDir(profile: string): Promise<string> {
  const explicit = process.env.CORIDIS_PROFILE_DIR
  if (explicit !== undefined && explicit !== '') return resolve(explicit)

  const here = dirname(fileURLToPath(import.meta.url))
  const candidates = [
    resolve(process.cwd(), 'profiles', profile),
    resolve(here, '..', '..', 'profiles', profile),
    resolve(here, '..', 'profiles', profile),
  ]
  for (const candidate of candidates) {
    try {
      await access(join(candidate, 'profile.yml'))
      return candidate
    } catch {
      // Try the next layout.
    }
  }
  throw new StartupError(
    `cannot find profile "${profile}"; looked in ${candidates.join(', ')}`,
  )
}

async function resolvePresetDir(preset: string): Promise<string> {
  const explicit = process.env.CORIDIS_PRESET_DIR
  if (explicit !== undefined && explicit !== '') return resolve(explicit)

  const here = dirname(fileURLToPath(import.meta.url))
  const candidates = [
    resolve(process.cwd(), 'presets'),
    resolve(here, '..', '..', 'presets'),
    resolve(here, '..', 'presets'),
  ]
  for (const candidate of candidates) {
    try {
      await access(presetPath(candidate, preset))
      return candidate
    } catch {
      // Try the next layout.
    }
  }
  throw new StartupError(
    `cannot find preset "${preset}"; looked in ${candidates.map(candidate => presetPath(candidate, preset)).join(', ')}`,
  )
}

/** Render a TUI launch failure without a stack trace. */
export function reportError(error: unknown): void {
  if (error instanceof UsageError) {
    process.stderr.write(`coridis-tui: ${error.message}\n`)
    process.stderr.write('Usage: coridis-tui [options] [initial prompt]\n')
    process.exitCode = 2
    return
  }
  if (error instanceof StartupError) {
    process.stderr.write(`coridis-tui: ${error.message}\n`)
    process.exitCode = 1
    return
  }
  const message = error instanceof Error ? error.stack ?? error.message : String(error)
  process.stderr.write(`coridis-tui: ${message}\n`)
  process.exitCode = 1
}
