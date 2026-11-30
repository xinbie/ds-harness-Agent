/**
 * Declarative agent presets. A preset lists plugin rows that are mounted before
 * the user's own patch files, so deployment defaults stay overridable while the
 * preset decides which optional tools an agent receives.
 *
 * @module @coridis/app-boot/preset
 */

import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { load } from 'js-yaml'
import { StartupError } from './errors.ts'
import type { PatchLayer, PatchRow, PatchUpdate } from './index.ts'

/** A preset definition loaded from `presets/<id>.yml`. */
export interface PresetManifest {
  readonly id: string
  readonly name?: string
  readonly description?: string
  readonly plugins: readonly PatchRow[]
  /** Optional row updates for deployment-level choices such as searchProvider. */
  readonly updates?: readonly PatchUpdate[]
}

/** A malformed or unreadable preset definition. */
export class PresetError extends StartupError {
  override readonly name: string = 'PresetError'
}

/** Resolve a preset file from a directory, rejecting path-like ids. */
export function presetPath(directory: string, id: string): string {
  if (!/^[a-z0-9][a-z0-9-]*$/.test(id)) {
    throw new PresetError(`invalid preset id "${id}"`)
  }
  return join(directory, `${id}.yml`)
}

/** Read and validate one preset file. */
export async function readPreset(file: string, expectedId?: string): Promise<PresetManifest> {
  let source: string
  try {
    source = await readFile(file, 'utf8')
  } catch (error) {
    throw new PresetError(`cannot read preset ${file}: ${describe(error)}`)
  }

  let document: unknown
  try {
    document = load(source)
  } catch (error) {
    throw new PresetError(`cannot parse preset ${file}: ${describe(error)}`)
  }
  if (!isRecord(document)) {
    throw new PresetError(`preset ${file} must be an object`)
  }

  const id = requiredString(document, 'id', file)
  if (expectedId !== undefined && id !== expectedId) {
    throw new PresetError(
      `preset ${file} declares id "${id}" but was loaded as "${expectedId}"`,
    )
  }

  const name = optionalString(document, 'name', file)
  const description = optionalString(document, 'description', file)
  if (!Array.isArray(document.plugins)) {
    throw new PresetError(`preset ${file} must declare a "plugins" array`)
  }

  const plugins: PatchRow[] = []
  const ids = new Set<string>()
  for (const raw of document.plugins) {
    const row = parsePluginRow(raw, file)
    if (ids.has(row.id)) {
      throw new PresetError(`preset ${file} declares duplicate plugin id "${row.id}"`)
    }
    ids.add(row.id)
    plugins.push(row)
  }

  const updates = parseUpdates(document.updates, file)
  return {
    id,
    ...(name === undefined ? {} : { name }),
    ...(description === undefined ? {} : { description }),
    plugins,
    ...(updates === undefined ? {} : { updates }),
  }
}

/** Convert a preset into the layer that app-boot applies before user patches. */
export function presetLayer(preset: PresetManifest): PatchLayer {
  return {
    insert: preset.plugins,
    ...(preset.updates === undefined ? {} : { updates: preset.updates }),
  }
}

function parseUpdates(value: unknown, file: string): PatchUpdate[] | undefined {
  if (value === undefined) return undefined
  if (!Array.isArray(value)) {
    throw new PresetError(`preset ${file} has an "updates" that is not a list`)
  }

  const updates: PatchUpdate[] = []
  const ids = new Set<string>()
  for (const raw of value) {
    if (!isRecord(raw)) {
      throw new PresetError(`preset ${file} contains a non-object update row`)
    }
    const id = requiredString(raw, 'id', `${file} update row`)
    if (ids.has(id)) {
      throw new PresetError(`preset ${file} declares duplicate update id "${id}"`)
    }
    ids.add(id)
    updates.push({
      id,
      ...(raw.name === undefined
        ? {}
        : { name: requiredString(raw, 'name', `${file} update "${id}"`) }),
      ...(Object.prototype.hasOwnProperty.call(raw, 'config') ? { config: raw.config } : {}),
      ...(raw.inject === undefined ? {} : { inject: parseInject(raw.inject, file, id) }),
      ...(raw.disabled === undefined ? {} : { disabled: parseBoolean(raw.disabled, file, id) }),
    })
  }
  return updates
}

function parsePluginRow(raw: unknown, file: string): PatchRow {
  if (!isRecord(raw)) {
    throw new PresetError(`preset ${file} contains a non-object plugin row`)
  }
  const id = requiredString(raw, 'id', `${file} plugin row`)
  const name = requiredString(raw, 'name', `${file} plugin "${id}"`)
  return {
    id,
    name,
    ...(Object.prototype.hasOwnProperty.call(raw, 'config') ? { config: raw.config } : {}),
    ...(raw.inject === undefined ? {} : { inject: parseInject(raw.inject, file, id) }),
    ...(raw.disabled === undefined ? {} : { disabled: parseBoolean(raw.disabled, file, id) }),
  }
}

function requiredString(
  value: Record<string, unknown>,
  key: string,
  source: string,
): string {
  const field = value[key]
  if (typeof field !== 'string' || field.trim() === '') {
    throw new PresetError(`${source} has an invalid "${key}"`)
  }
  return field
}

function optionalString(
  value: Record<string, unknown>,
  key: string,
  source: string,
): string | undefined {
  const field = value[key]
  if (field === undefined) return undefined
  if (typeof field !== 'string') {
    throw new PresetError(`preset ${source} has an invalid "${key}"`)
  }
  return field
}

function parseInject(value: unknown, file: string, id: string): readonly string[] {
  if (!Array.isArray(value) || value.some(item => typeof item !== 'string')) {
    throw new PresetError(`preset ${file} plugin "${id}" has an invalid "inject"`)
  }
  return value as string[]
}

function parseBoolean(value: unknown, file: string, id: string): boolean {
  if (typeof value !== 'boolean') {
    throw new PresetError(`preset ${file} plugin "${id}" has an invalid "disabled"`)
  }
  return value
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
