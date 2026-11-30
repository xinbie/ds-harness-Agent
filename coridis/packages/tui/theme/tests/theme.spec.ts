import { describe, expect, it } from 'vitest'
import { detectColorMode, hexToRgb, rgbToAnsi256 } from '../src/color.ts'
import { colorSgr, RESET, sgr } from '../src/ansi.ts'
import { theme } from '../src/tokens.ts'

describe('color math', () => {
  it('parses hex colors with and without a leading hash', () => {
    expect(hexToRgb('#151517')).toEqual({ r: 21, g: 21, b: 23 })
    expect(hexToRgb('F2F3F5')).toEqual({ r: 242, g: 243, b: 245 })
  })

  it('rejects malformed colors', () => {
    expect(() => hexToRgb('#123')).toThrow('invalid hex color')
  })

  it('maps gray and chromatic colors onto the xterm 256 palette', () => {
    expect(rgbToAnsi256({ r: 0, g: 0, b: 0 })).toBe(16)
    expect(rgbToAnsi256({ r: 255, g: 255, b: 255 })).toBe(231)
    expect(rgbToAnsi256({ r: 21, g: 21, b: 23 })).toBe(16)
    expect(rgbToAnsi256({ r: 255, g: 0, b: 0 })).toBe(196)
  })
})

describe('color mode detection', () => {
  it('prefers NO_COLOR and FORCE_COLOR over COLORTERM', () => {
    expect(detectColorMode({ NO_COLOR: '1', COLORTERM: 'truecolor' })).toBe('mono')
    expect(detectColorMode({ FORCE_COLOR: '0', COLORTERM: 'truecolor' })).toBe('mono')
    expect(detectColorMode({ COLORTERM: 'truecolor' })).toBe('truecolor')
    expect(detectColorMode({ TERM: 'xterm-256color' })).toBe('256')
  })
})

describe('SGR encoding', () => {
  it('emits 24-bit sequences in truecolor mode', () => {
    expect(colorSgr({ r: 242, g: 243, b: 245 }, 'fg', 'truecolor'))
      .toBe('\x1b[38;2;242;243;245m')
    expect(colorSgr({ r: 44, g: 44, b: 46 }, 'bg', 'truecolor'))
      .toBe('\x1b[48;2;44;44;46m')
  })

  it('emits indexed sequences in 256-color mode', () => {
    expect(colorSgr({ r: 255, g: 0, b: 0 }, 'fg', '256')).toBe('\x1b[38;5;196m')
  })

  it('drops color but keeps attributes in mono mode', () => {
    expect(sgr({ fg: theme.textPrimary.rgb, bold: true, dim: true }, 'mono'))
      .toBe('\x1b[1m\x1b[2m')
    expect(colorSgr({ r: 1, g: 2, b: 3 }, 'fg', 'mono')).toBe('')
  })

  it('encodes every documented token', () => {
    expect(RESET).toBe('\x1b[0m')
    expect(sgr({ fg: theme.accentText.rgb }, 'truecolor'))
      .toBe('\x1b[38;2;224;161;138m')
    expect(sgr({ fg: theme.brand.rgb }, 'truecolor'))
      .toBe('\x1b[38;2;217;119;87m')
    expect(theme.bgBadge.ansi256).toBe(67)
    expect(theme.bgBase.ansi256).toBe(232)
  })
})
