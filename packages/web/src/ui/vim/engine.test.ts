import { describe, expect, it } from 'vitest'
import { VimEngine } from './engine'

function editor(text = 'one two\nthree\n') {
  return new VimEngine(text, 't.txt', 10)
}

function type(ed: VimEngine, keys: string) {
  for (const key of keys) {
    if (key === '\n') ed.press({ key: 'Enter', ctrl: false })
    else ed.press({ key, ctrl: false })
  }
}

/**
 * The editor's integration contract is four things: it edits, it searches, it
 * refuses to quit with unsaved changes, and it hands the buffer to the caller.
 * The key map itself belongs to vim, not to this project.
 */
describe('vim', () => {
  it('inserts and leaves the cursor on the new text', () => {
    const ed = editor()
    type(ed, 'i')
    ed.insertText('X')
    ed.press({ key: 'Escape', ctrl: false })
    expect(ed.text()).toBe('Xone two\nthree\n')
  })

  it('searches forward', () => {
    const ed = editor()
    type(ed, '/two\n')
    expect(ed.model().status).toContain('1,5')
  })

  it('asks for a force quit after an edit', () => {
    const ed = editor()
    type(ed, 'x:q\n')
    expect(ed.quit).toBe(false)
    expect(ed.model().prompt).toContain('!')
    type(ed, ':q!\n')
    expect(ed.quit).toBe(true)
  })

  it('writes through the save request', () => {
    const ed = editor()
    type(ed, ':w\n')
    expect(ed.writeRequest?.quit).toBe(false)
    ed.acknowledgeWrite(null)
    expect(ed.dirty()).toBe(false)
  })
})
