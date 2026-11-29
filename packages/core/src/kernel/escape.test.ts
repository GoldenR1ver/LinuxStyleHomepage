import { describe, expect, it } from 'vitest'
import { stripAll, stripLinks } from './text'
import { displayWidth, padEndDisplay } from './text'

const ESC = '\x1b'
const LINK = `${ESC}]8;;cmd:ls${ESC}\\dir${ESC}]8;;${ESC}\\`

describe('escape', () => {
  it('drops a link target and keeps the text', () => {
    expect(stripLinks(LINK)).toBe('dir')
    expect(stripLinks(`${ESC}[31mred${ESC}[0m`)).toBe(`${ESC}[31mred${ESC}[0m`)
  })

  it('drops color too', () => {
    expect(stripAll(`${ESC}[31m${LINK}${ESC}[0m`)).toBe('dir')
  })
})

describe('width', () => {
  it('ignores color and links', () => {
    expect(displayWidth(LINK)).toBe(3)
    expect(displayWidth(`${ESC}[34m${LINK}${ESC}[0m`)).toBe(3)
    expect(padEndDisplay(LINK, 6)).toBe(`${LINK}   `)
  })

  it('counts a wide character as two cells', () => {
    expect(displayWidth('中文')).toBe(4)
    expect(displayWidth('📚')).toBe(2)
  })

  it('gives a variation selector or a joiner no cell of its own', () => {
    // 🛠 is text-presentation by default and is written with U+FE0F to force the
    // emoji glyph; the selector modifies the glyph and must not add a column.
    expect(displayWidth('🛠\uFE0F')).toBe(2)
    // A joiner is not measured either, so a joined pair counts its two glyphs.
    // (This is a cell count, not grapheme clustering: measuring what the font
    // draws is the browser's job, not the column padder's.)
    expect(displayWidth('👨\u200D👩')).toBe(4)
  })
})
