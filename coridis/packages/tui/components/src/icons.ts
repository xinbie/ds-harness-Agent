/**
 * Unicode glyphs with an ASCII fallback. The setting is per surface, not
 * global, so a user can keep Unicode content while forcing box-drawing off.
 *
 * @module @coridis/tui-components/icons
 */

/** Glyph names used by the components. */
export type IconName =
  | 'brand'
  | 'menu'
  | 'plus'
  | 'folder'
  | 'search'
  | 'filter'
  | 'settings'
  | 'shield'
  | 'send'
  | 'chevron'
  | 'check'
  | 'cross'
  | 'spinner'

const UNICODE: Readonly<Record<IconName, string>> = {
  brand: '◈',
  menu: '≡',
  plus: '+',
  folder: '▸',
  search: '⌕',
  filter: '≡',
  settings: '⚙',
  shield: '⛨',
  send: '↑',
  chevron: '▾',
  check: '✓',
  cross: '✗',
  spinner: '◐',
}

const ASCII: Readonly<Record<IconName, string>> = {
  brand: '#',
  menu: '=',
  plus: '+',
  folder: '>',
  search: '?',
  filter: '=',
  settings: '*',
  shield: '[W]',
  send: '^',
  chevron: 'v',
  check: '+',
  cross: 'x',
  spinner: '*',
}

/** Resolve one glyph. */
export function icon(name: IconName, unicode = true): string {
  return unicode ? UNICODE[name] : ASCII[name]
}
