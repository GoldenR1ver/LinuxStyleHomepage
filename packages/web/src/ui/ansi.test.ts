import { describe, expect, it } from 'vitest'
import { parseAnsi, parseLines } from './ansi'

const ESC = '\x1b'

/**
 * The parser's contract is the three escape families it claims to read: SGR
 * color, OSC 8 links, OSC 5522 motion. Which palette slot means which colour
 * is a stylesheet question, tested by the theme files instead.
 */
describe('ansi', () => {
  it('reads color', () => {
    const spans = parseAnsi(`${ESC}[1;33mhi${ESC}[0m there`)
    expect(spans[0]).toEqual({ text: 'hi', className: 'bold fg-yellow' })
    expect(spans[1]).toEqual({ text: ' there', className: '' })
  })

  it('reads an OSC 8 link and closes it', () => {
    const link = `${ESC}]8;;cmd:ls%20%2Fhome${ESC}\\ls${ESC}]8;;${ESC}\\ tail`
    const spans = parseAnsi(link)
    expect(spans[0]).toEqual({ text: 'ls', className: '', href: 'cmd:ls%20%2Fhome' })
    expect(spans[1]).toEqual({ text: ' tail', className: '' })
  })

  it('keeps color inside a link', () => {
    const link = `${ESC}]8;;https://example.test${ESC}\\${ESC}[34mweb${ESC}[0m${ESC}]8;;${ESC}\\`
    const spans = parseAnsi(link)
    expect(spans[0]?.href).toBe('https://example.test')
    expect(spans[0]?.className).toBe('fg-blue')
  })

  it('reads a motion region and clamps its rate', () => {
    const spans = parseAnsi(`${ESC}]5522;type;90${ESC}\\hi${ESC}]5522${ESC}\\!`)
    expect(spans[0]).toMatchObject({ text: 'hi', anim: { mode: 'type', rate: 90 } })
    expect(spans[1]?.anim).toBeUndefined()

    expect(parseAnsi(`${ESC}]5522;type;1${ESC}\\x`)[0]?.anim?.rate).toBe(30)
    expect(parseAnsi(`${ESC}]5522;type;9999${ESC}\\x`)[0]?.anim?.rate).toBe(240)
  })

  it('carries color, links and motion across a newline', () => {
    const text = `${ESC}[33ma${ESC}]8;;cmd:ls${ESC}\\b\nc${ESC}]8;;${ESC}\\!${ESC}[0m`
    const lines = parseLines(text)
    expect(lines).toHaveLength(2)
    expect(lines[1]?.spans[0]).toMatchObject({ className: 'fg-yellow', href: 'cmd:ls' })
    expect(lines[1]?.spans[1]?.href).toBeUndefined()
  })
})
