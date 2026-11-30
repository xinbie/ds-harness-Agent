#!/usr/bin/env node
/**
 * `coridis-tui` entry. Parses static options, prints help/version, or boots
 * the interactive app.
 *
 * @module @coridis/tui-app/bin
 */

import { pathToFileURL } from 'node:url'
import { parseArgs } from './args.ts'
import { main } from './main.ts'
import { reportError } from './profile-boot.ts'

// A closed stdout (for example `coridis-tui | head`) is not a run failure.
process.stdout.on('error', (error: NodeJS.ErrnoException) => {
  if (error.code === 'EPIPE') process.exit(0)
  throw error
})

/** Run the public interactive CLI. */
export async function runCli(argv: readonly string[] = process.argv.slice(2)): Promise<void> {
  try {
    const invocation = parseArgs(argv)
    switch (invocation.mode) {
      case 'help':
        process.stdout.write([
          'coridis-tui - interactive cordis terminal',
          '',
          'Usage: coridis-tui [options] [initial prompt]',
          '',
          'Options:',
          '  --profile <name>    Profile to launch (default: tui)',
          '  --preset <name>     Agent preset (default: standard)',
          '  --patch <file>      Extra patch file; repeatable',
          '  --model <id>        Override the agent model',
          '  --workspace <dir>   Workspace shown in the UI',
          '  --session <id>      Adopt an existing session id',
          '  --color <mode>      auto | truecolor | 256 | mono',
          '  --no-color          Force monochrome',
          '  --ascii             ASCII glyph fallback',
          '  -h, --help          Show this help',
          '  -v, --version       Show the version',
          '',
          'Environment:',
          '  DEEPSEEK_API_KEY    DeepSeek API key (model + default search)',
          '  TAVILY_API_KEY      Tavily key when standard selects tavily or --preset tavily',
          '  CORIDIS_PROFILE_DIR Override the profile directory',
          '  CORIDIS_PRESET_DIR  Override the preset directory',
          '',
        ].join('\n'))
        return
      case 'version':
        process.stdout.write('coridis-tui 0.0.0\n')
        return
      case 'run':
        await main(invocation)
        return
    }
  } catch (error) {
    reportError(error)
  }
}

const entry = process.argv[1]
if (entry !== undefined && import.meta.url === pathToFileURL(entry).href) {
  await runCli()
}
