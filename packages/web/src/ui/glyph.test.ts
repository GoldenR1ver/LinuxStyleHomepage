import { describe, expect, it } from 'vitest'
import { glyphRuns } from './glyph'

/**
 * The one thing this split must never do is lose text. A renderer that returns
 * an empty node for an ordinary string turns every printed page blank, which is
 * exactly the bug this file exists to catch.
 */
describe('glyphRuns', () => {
  it('keeps a plain string whole', () => {
    const text = 'Your working directory\n\nmail --user you@example.com\n'
    expect(glyphRuns(text)).toEqual([{ text, glyph: false }])
  })

  it('never loses a character, whatever the mix', () => {
    const samples = [
      '',
      'plain',
      '📄',
      '📄 about.txt',
      'two 📄 and 📁 here',
      '🏠\uFE0F this directory',
      '👨\u200D👩\u200D👧 family',
      'no emoji at all',
      '末尾有中文和 📄',
    ]
    for (const sample of samples) {
      expect(glyphRuns(sample).map((run) => run.text).join('')).toBe(sample)
    }
  })

  it('puts each emoji in a run of its own', () => {
    const runs = glyphRuns('📄 about.txt')
    expect(runs[0]).toEqual({ text: '📄', glyph: true })
    expect(runs[1]).toEqual({ text: ' about.txt', glyph: false })
  })

  it('keeps a variation selector or a joiner with its glyph', () => {
    // U+FE0F forces the emoji presentation; splitting it off would leave a bare
    // text-presentation symbol behind, which is the mismatch between themes.
    const heart = glyphRuns('❤\uFE0F')
    expect(heart).toEqual([{ text: '❤\uFE0F', glyph: true }])

    const family = glyphRuns('👨\u200D👩\u200D👧')
    expect(family).toEqual([{ text: '👨\u200D👩\u200D👧', glyph: true }])
  })

  it('keeps a skin tone with its glyph', () => {
    expect(glyphRuns('👍🏽 ok')[0]).toEqual({ text: '👍🏽', glyph: true })
  })
})
