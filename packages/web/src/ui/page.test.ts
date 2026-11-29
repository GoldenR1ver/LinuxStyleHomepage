import { describe, expect, it } from 'vitest'
import { pageGroups } from './page'

const page = [
  'Intro line.',
  '',
  '/',
  '|-- etc',
  '|   `-- hostname',
  '',
  '```',
  'const x = 1',
  '```',
  '',
  '| a | b |',
  '| - | - |',
  '',
  '    indented code',
  '',
  'Closing prose.',
].join('\n')

/**
 * The one rule the renderer needs: a tree, a fence, a table or indented code
 * keeps the monospace face, and prose does not. Which exact block goes where
 * is a layout choice.
 */
describe('pageGroups', () => {
  it('keeps trees, code fences, tables and indented code monospace', () => {
    const groups = pageGroups(page)
    const block = groups.filter((group) => group.block).map((group) => group.text).join('\n')
    for (const text of ['|-- etc', 'const x = 1', '| a | b |', '    indented code']) {
      expect(block).toContain(text)
    }
    expect(groups.some((group) => group.text.includes('Closing prose.') && !group.block)).toBe(true)
  })
})
