import { describe, expect, it } from 'vitest'
import { createShell } from '../app/session'
import { boot, guest } from '../testkit'
import { runLine } from '../shell/runner'
import { Mux } from './mux'

/** A shell pane on a real (if tiny) machine, attached to a mux. */
function session() {
  const { rt } = boot({ user: guest('ada') })
  const ctx = createShell(rt, guest('ada'), '/home/ada')
  const mux = new Mux((from) => createShell(rt, from?.user ?? ctx.user, from?.cwd ?? '/home/ada'))
  const pane = mux.start('main', ctx)
  rt.mux = mux
  const run = (line: string) => runLine(line, ctx)
  return { ctx, mux, pane, run }
}

/**
 * The pane tree's contract: a split makes a pane, panes are addressable, and
 * the last one cannot be closed. Divider arithmetic and window naming are
 * details of the layout, not of the model.
 */
describe('tmux', () => {
  it('lists sessions, windows and panes', async () => {
    const { run } = session()
    expect((await run('tmux ls')).stdout).toBe('main* 1 window\n')
    expect((await run('tmux list-windows')).stdout).toContain('0: sh*')
    expect((await run('tmux list-panes')).stdout).toContain('*')
  })

  it('splits both ways and reports the pane tally', async () => {
    const { mux, run } = session()
    expect((await run('tmux split-window')).code).toBe(0)
    expect((await run('tmux split-window -h')).code).toBe(0)
    expect(mux.paneCount()).toBe(3)
  })

  it('keeps windows and sessions apart', async () => {
    const { mux, run } = session()
    await run('tmux new-window')
    await run('tmux new -s work')
    expect(mux.attachedSession().name).toBe('work')
    expect((await run('tmux kill-session -t work')).code).toBe(0)
    expect(mux.attachedSession().name).toBe('main')
  })

  it('refuses to kill the last pane or the last window', async () => {
    const { run } = session()
    expect((await run('tmux kill-pane')).code).toBe(1)
    expect((await run('tmux kill-window')).code).toBe(1)
  })

  it('reports that tmux is missing where there is no mux', async () => {
    const { rt } = boot()
    const ctx = createShell(rt, guest('ada'), '/home/ada')
    rt.mux = null
    expect((await runLine('tmux ls', ctx)).code).toBe(1)
  })
})
