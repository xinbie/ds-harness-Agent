import { describe, expect, it } from 'vitest'
import { CellBuffer, rect } from '@coridis/tui-render'
import { theme } from '@coridis/tui-theme'
import { drawApproval } from '../src/approval.ts'
import { drawBanner } from '../src/banner.ts'
import { drawChip } from '../src/chips.ts'
import { composerLineCount, drawComposer, layoutPrompt, stopButtonRect } from '../src/composer.ts'
import { drawDiff } from '../src/diff.ts'
import { drawHero } from '../src/hero.ts'
import { icon } from '../src/icons.ts'
import { drawSidebar } from '../src/sidebar.ts'
import { drawStatusBar } from '../src/status-bar.ts'
import { drawTranscript, maxTranscriptScroll } from '../src/transcript.ts'

function screen(width = 80, height = 24): CellBuffer {
  return new CellBuffer(width, height)
}

describe('icons', () => {
  it('has a complete ASCII fallback', () => {
    expect(icon('brand', true)).toBe('◈')
    expect(icon('brand', false)).toBe('#')
    expect(icon('shield', false)).toBe('[W]')
  })
})

describe('sidebar', () => {
  it('draws the brand, new-session card, and selected workspace', () => {
    const buffer = screen(30, 20)
    drawSidebar(buffer, rect(0, 0, 30, 20), {
      workspaces: ['bidding', 'recordingHomepage', 'Ungrouped'],
      selected: 0,
    })
    const text = buffer.toLines().join('\n')
    expect(text).toContain('coridis')
    expect(text).toContain('New Session')
    expect(text).toContain('WORKSPACES')
    expect(text).toContain('bidding')
    expect(text).toContain('Settings')
  })
})

describe('hero', () => {
  it('draws the title, badge, and modes', () => {
    const buffer = screen(80, 20)
    drawHero(buffer, rect(0, 0, 80, 20), {
      title: 'Into the Unknown',
      badge: 'Preview',
      modes: ['bidding', 'Standard mode'],
    })
    const text = buffer.toLines().join('\n')
    expect(text).toContain('Into the Unknown')
    expect(text).toContain('[Preview]')
    expect(text).toContain('Standard mode')
  })
})

describe('banner', () => {
  it('draws the whale mark beside the product, model, and workspace lines', () => {
    const buffer = screen(100, 9)
    drawBanner(buffer, rect(0, 0, 100, 9), {
      version: '1.2.3',
      model: 'deepseek-chat',
      effort: 'high',
      billing: 'API Usage Billing',
      workspace: '/workspace/bidding',
    })
    const lines = buffer.toLines()
    // 23×8 half-block whale occupies the old DEEPSEEK footprint.
    expect(lines[0]).toContain('▄▄▄▄▄▄▄██')
    expect(lines[2]).toContain('▄███████████████▄')
    expect(lines[7]).toContain('▀▀▀███████▀')
    const text = lines.join('\n')
    expect(text).toContain('coridis v1.2.3')
    expect(text).toContain('deepseek-chat with high effort · API Usage Billing')
    expect(text).toContain('/workspace/bidding')
  })

  it('falls back to ASCII cells when unicode is disabled', () => {
    const buffer = screen(100, 9)
    drawBanner(buffer, rect(0, 0, 100, 9), { unicode: false })
    const text = buffer.toLines().join('\n')
    expect(text).toContain('###')
    expect(text).not.toContain('▄')
  })

  it('hides the whale when the banner is too narrow or short', () => {
    const narrow = screen(40, 3)
    drawBanner(narrow, rect(0, 0, 40, 3))
    expect(narrow.toLines().join('\n')).not.toContain('▄')

    const short = screen(100, 6)
    drawBanner(short, rect(0, 0, 100, 6))
    const text = short.toLines().join('\n')
    expect(text).not.toContain('▄')
    expect(text).toContain('coridis v0.0.0')
  })

  it('uses a three-color band per row that travels upward over time', () => {
    const first = screen(100, 9)
    drawBanner(first, rect(0, 0, 100, 9), { now: 0 })
    const pixelFg = (buffer: CellBuffer, x: number, y = 0): string => {
      const fg = buffer.get(x, y).fg
      return `${fg?.r},${fg?.g},${fg?.b}`
    }
    // One color per row: horizontally constant, vertically stepped.
    expect(pixelFg(first, 6, 0)).toBe(pixelFg(first, 7, 0))
    expect(pixelFg(first, 6, 0)).not.toBe(pixelFg(first, 6, 1))

    // Advancing the clock moves the band one row upward: each row takes the
    // color that was one row below it.
    const later = screen(100, 9)
    drawBanner(later, rect(0, 0, 100, 9), { now: 240 })
    expect(pixelFg(later, 6, 0)).toBe(pixelFg(first, 6, 1))
    expect(pixelFg(later, 6, 0)).not.toBe(pixelFg(first, 6, 0))
  })
})

describe('composer', () => {
  it('draws the borderless prompt and block caret in the middle of input', () => {
    const buffer = screen(20, 3)
    drawComposer(buffer, rect(0, 0, 20, 3), { value: 'hello', cursor: 2 })
    expect(buffer.toLines().join('\n')).toContain('> he█lo')
    expect(buffer.get(5, 0).char).toBe('█')
  })

  it('shows an optional placeholder on an empty prompt', () => {
    const buffer = screen(30, 1)
    drawComposer(buffer, rect(0, 0, 30, 1), { value: '', placeholder: 'type here' })
    expect(buffer.toLines().join('\n')).toContain('> █ype here')
  })

  it('draws the rounded frame, state hint, and Stop button', () => {
    const buffer = screen(40, 4)
    drawComposer(buffer, rect(0, 0, 40, 4), { value: 'hello' })
    const text = buffer.toLines().join('\n')
    expect(text).toContain('╭')
    expect(text).toContain('╰')
    expect(text).toContain('> hello')
    expect(text).toContain('Enter send · Ctrl+C stop')
    expect(text).toContain('[ Stop ]')
  })

  it('enables the Stop button while a turn is running', () => {
    const buffer = screen(40, 4)
    drawComposer(buffer, rect(0, 0, 40, 4), { value: 'hello', running: true })
    const text = buffer.toLines().join('\n')
    expect(text).toContain('Working…')
    const button = stopButtonRect(rect(0, 0, 40, 4))
    expect(buffer.get(button.x, button.y).bg).toEqual(theme.markDim.rgb)
  })

  it('wraps by display width and keeps a caret at a full line visible', () => {
    expect(layoutPrompt('abcdef', 6, 4).lines.map(line => line.text)).toEqual(['abcd', 'ef'])
    expect(layoutPrompt('abcdef', 6, 4).cursorLine).toBe(1)
    expect(layoutPrompt('abcd', 4, 4).lines.map(line => line.text)).toEqual(['abcd', ''])
    expect(composerLineCount('abcd', 4, 4)).toBe(2)
    expect(composerLineCount('a\nb', 10, 2)).toBe(2)
  })
})

describe('transcript', () => {
  it('draws user, assistant, tool, and error entries', () => {
    const buffer = screen(60, 12)
    drawTranscript(buffer, rect(0, 0, 60, 12), [
      { role: 'user', text: 'find the docs' },
      { role: 'assistant', text: 'I will fetch them.' },
      {
        role: 'tool',
        name: 'web_fetch',
        text: '{"url":"https://example.com"}',
        toolState: 'call',
      },
      {
        role: 'tool',
        name: 'web_fetch',
        text: 'Example page',
        toolState: 'result',
      },
      { role: 'error', text: 'network unavailable' },
    ], true)
    const text = buffer.toLines().join('\n')
    expect(text).toContain('> find the docs')
    expect(text).toContain('I will fetch them.')
    expect(text).toContain('▸ web_fetch {"url":"https://example.com"}')
    expect(text).toContain('▸ web_fetch → Example page')
    expect(text).toContain('✗ network unavailable')
    expect(text).toContain('◐ Working…')
  })

  it('renders assistant Markdown with heading, bold, code, and list styles', () => {
    const buffer = screen(60, 10)
    drawTranscript(buffer, rect(0, 0, 60, 10), [
      { role: 'assistant', text: '# Title\n\n**BOLD** `CODE`\n\n- item' },
    ])
    const text = buffer.toLines().join('\n')
    expect(text).toContain('Title')
    expect(text).toContain('BOLD')
    expect(text).toContain('CODE')
    expect(text).toContain('- item')
    expect(text).not.toContain('#')

    const cells: ReturnType<typeof buffer.get>[] = []
    for (let y = 0; y < 10; y++) {
      for (let x = 0; x < 60; x++) cells.push(buffer.get(x, y))
    }
    expect(cells.some(cell =>
      cell.char === 'B' && cell.bold === true && cell.fg?.b === theme.mark.rgb.b,
    )).toBe(true)
    expect(cells.find(cell => cell.char === 'C')?.bg).toEqual(theme.bgCard.rgb)
  })

  it('colors links and bare URLs blue in assistant and tool rows', () => {
    const buffer = screen(60, 8)
    drawTranscript(buffer, rect(0, 0, 60, 8), [
      { role: 'assistant', text: 'see https://example.com/a' },
      {
        role: 'tool',
        name: 'web_fetch',
        text: 'https://cordis.example/docs',
        toolState: 'result',
      },
    ])
    const cells: ReturnType<typeof buffer.get>[] = []
    for (let y = 0; y < 8; y++) {
      for (let x = 0; x < 60; x++) cells.push(buffer.get(x, y))
    }
    const urlCells = cells.filter(cell =>
      cell.fg !== undefined && cell.fg.r === theme.mark.rgb.r && cell.fg.g === theme.mark.rgb.g,
    )
    // Both the assistant autolink and the tool-result URL use the blue token.
    expect(urlCells.length).toBeGreaterThan('https://example.com/a'.length)
  })

  it('scrolls the transcript window up from the live bottom', () => {
    const entries = Array.from({ length: 6 }, (_, index) => ({
      role: 'assistant' as const,
      text: `line ${index}`,
    }))
    expect(maxTranscriptScroll(entries, 40, 4)).toBeGreaterThan(2)

    const buffer = screen(40, 4)
    drawTranscript(buffer, rect(0, 0, 40, 4), entries, false, true, 2)
    const text = buffer.toLines().join('\n')
    expect(text).toContain('line 3')
    expect(text).toContain('line 4')
    expect(text).not.toContain('line 0')
    expect(text).not.toContain('line 5')
  })
})

describe('status bar, chips, diff, approval', () => {
  it('draws the mode badge, shortcut hints, and running status', () => {
    const buffer = screen(60, 1)
    drawStatusBar(buffer, rect(0, 0, 60, 1), { running: true })
    const text = buffer.toLines()[0] ?? ''
    expect(text).toContain('▐M▌')
    expect(text).toContain('manual mode on')
    expect(text).toContain('? for shortcuts')
    expect(text).toContain('Working…')
  })

  it('keeps the right status and falls back to ASCII', () => {
    const buffer = screen(40, 1)
    drawStatusBar(buffer, rect(0, 0, 40, 1), {
      right: 'Auto-updating...',
      unicode: false,
    })
    const text = buffer.toLines()[0] ?? ''
    expect(text).toContain('[M]')
    expect(text).toContain('Auto-updating...')
  })

  it('returns the column after a chip', () => {
    const buffer = screen(20, 1)
    expect(drawChip(buffer, 0, 0, 20, { label: 'bidding' })).toBe(10)
  })

  it('colors diff markers and approval options', () => {
    const buffer = screen(40, 10)
    drawDiff(buffer, rect(0, 0, 40, 3), [
      { kind: 'add', text: 'new', newLine: 2 },
      { kind: 'remove', text: 'old', oldLine: 2 },
      { kind: 'context', text: 'same', newLine: 3 },
    ])
    drawApproval(buffer, rect(0, 4, 40, 6), {
      title: 'Allow write?',
      detail: 'src/agent.ts',
      options: [{ label: 'Allow' }, { label: 'Deny' }],
      selected: 0,
    })
    const text = buffer.toLines().join('\n')
    expect(text).toContain('+new')
    expect(text).toContain('-old')
    expect(text).toContain('Allow write?')
    expect(text).toContain('[1] Allow')
  })
})
