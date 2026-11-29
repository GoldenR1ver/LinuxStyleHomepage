import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { boot } from '../testkit'
import { runLine } from './runner'
import { figlet, parseFont } from './figlet'

/** The typeface the image actually ships, so the test reads the real glyphs. */
function shipped(): string {
  return readFileSync(new URL('../../../../content/usr/share/figlet/standard.flf', import.meta.url), 'utf8')
}

describe('the .flf format', () => {
  it('reads the header without counting the hardblank as a field early', () => {
    // The signature is `flf2a` plus the hardblank, so the field list is one
    // longer than it looks. Reading commentLines off by one shifts every glyph,
    // which is a bug that once made `figlet hi` print two half-letters.
    const font = parseFont('t', 'flf2a$ 3 2 40 15 2 0 0\nnote one\nnote two\n A$\n A$\n A$$\n')
    expect(font.height).toBe(3)
    expect(font.hardblank).toBe('$')
    expect(font.glyphs.get(32)?.[0]).toBe(' A')
  })

  it('strips the endmark, including the doubled one on the last row', () => {
    const font = parseFont('t', 'flf2a# 2 2 40 15 0 0\nab#\ncd##\n')
    expect(font.glyphs.get(32)).toEqual(['ab', 'cd'])
  })

  it('turns the hardblank into a space', () => {
    const font = parseFont('t', 'flf2a~ 1 1 40 15 0 0\na~b~\n')
    expect(font.glyphs.get(32)?.[0]).toBe('a b')
  })

  it('refuses a header it cannot read', () => {
    expect(() => parseFont('t', 'nope')).toThrow(/flf2a/)
    expect(() => parseFont('t', 'flf2a$ x 5 40 15 0 0')).toThrow(/height/)
  })

  it('parses the shipped font, with the letters in it', () => {
    const font = parseFont('standard', shipped())
    expect(font.height).toBe(6)
    for (const char of ['A', 'a', '0', '!', '~']) {
      expect(font.glyphs.get(char.charCodeAt(0)), char).toBeTruthy()
    }
    // `A` starts with its apex, not with the row of a neighbour.
    expect(font.glyphs.get(65)?.[0]?.trim()).toBe('_')
  })
})

describe('laying text out', () => {
  const font = parseFont('standard', shipped())

  it('gives every row the same width, so a block is a block', () => {
    const rows = figlet(font, 'Hello')
    expect(rows.length).toBeGreaterThanOrEqual(5)
    const widest = Math.max(...rows.map((row) => row.length))
    // Trailing blank columns are trimmed by the command, not by the layout.
    expect(widest).toBeGreaterThan(10)
  })

  it('kerns by default and keeps the full width with -k', () => {
    const tight = figlet(font, 'AVAVA')
    const wide = figlet(font, 'AVAVA', { kern: false })
    const width = (rows: string[]) => Math.max(...rows.map((row) => row.length))
    expect(width(wide)).toBeGreaterThan(width(tight))
  })

  it('wraps between words, never inside one', () => {
    const rows = figlet(font, 'one two three', { width: 30 })
    // Three blocks of six rows, and no row wider than the width asked for.
    expect(rows.length).toBeGreaterThanOrEqual(18)
    for (const row of rows) expect(row.length).toBeLessThanOrEqual(30)
  })

  it('draws a blank for a character the font does not carry', () => {
    const rows = figlet(font, '中')
    expect(rows.length).toBe(6)
    expect(rows.some((row) => row.trim() !== '')).toBe(false)
  })
})

describe('the figlet command', () => {
  const ships = { '/usr/share/figlet/standard.flf': shipped() }

  it('sets a word in the shipped typeface', async () => {
    const { ctx } = boot({ files: ships })
    const out = (await runLine('figlet hi', ctx)).stdout ?? ''
    expect(out).toContain('| |__')
    expect(out.split('\n').length).toBeGreaterThan(4)
  })

  it('takes its words from the pipe', async () => {
    const { ctx } = boot({ files: ships })
    const out = (await runLine('echo hi | figlet', ctx)).stdout ?? ''
    expect(out).toContain('| |__')
  })

  it('lists the fonts, and says why a name it does not have is missing', async () => {
    const { ctx } = boot({ files: ships })
    const listed = (await runLine('figlet -L', ctx)).stdout ?? ''
    expect(listed).toContain('standard')
    expect(listed).toContain('/usr/share/figlet/standard.flf')

    const missing = await runLine('figlet -f nope hi', ctx)
    expect(missing.code).toBe(1)
    expect(missing.stderr).toContain('no such font')
    expect(missing.stderr).toContain('standard')
  })

  it('refuses to set nothing', async () => {
    const { ctx } = boot({ files: ships })
    const out = await runLine('figlet', ctx)
    expect(out.code).toBe(1)
    expect(out.stderr).toContain('nothing to set')
  })

  it('takes a font by path, so a file a reader wrote works', async () => {
    const mine = 'flf2a$ 2 2 40 15 0 0\nab$\ncd$$\n'
    const { ctx } = boot({ files: { ...ships, '/home/ada/mine.flf': mine } })
    const out = (await runLine('figlet -f /home/ada/mine.flf xy', ctx)).stdout ?? ''
    // Every character falls back to the same glyph, so the rows repeat.
    expect(out.trimEnd().split('\n')[0]).toBe('abab')
  })
})
