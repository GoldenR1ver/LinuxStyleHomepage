import { describe, expect, it } from 'vitest'
import { boot } from '../testkit'
import { runLine } from './runner'
import { drawFire, fireFrames, seeded, stepFire } from './commands/fire'

const HEAT_MAX = 36

describe('the fire field', () => {
  it('keeps the bottom row at full heat, which is the source', () => {
    const rows = 6
    const cols = 5
    const field = new Uint8Array(rows * cols)
    stepFire(field, rows, cols, seeded(1))
    for (let col = 0; col < cols; col++) {
      expect(field[(rows - 1) * cols + col]).toBe(HEAT_MAX)
    }
  })

  it('cools upward, so the top of a tall box goes dark', () => {
    const rows = 14
    const cols = 24
    const [frame] = fireFrames(rows, cols, 1, seeded(7))
    const top = frame?.[0] ?? ''
    // The top row is mostly blank: a fire with a full top row is a wall of noise.
    const blank = [...top].filter((char) => char === ' ').length
    expect(blank).toBeGreaterThan(top.length / 2)
  })

  it('draws from the ramp, and only from the ramp', () => {
    const ramp = new Set([' ', '.', ':', '-', '=', '+', '*', '#', '%', '@'])
    const frame = fireFrames(8, 12, 1, seeded(3))[0] ?? []
    for (const line of frame) {
      expect(line.length).toBe(12)
      for (const char of line) expect(ramp.has(char)).toBe(true)
    }
  })

  it('gives the same seed the same fire, so a run can be repeated and tested', () => {
    const first = fireFrames(8, 10, 3, seeded(42))
    const second = fireFrames(8, 10, 3, seeded(42))
    expect(first).toEqual(second)
    // And a different seed, a different fire.
    expect(fireFrames(8, 10, 3, seeded(43))).not.toEqual(first)
  })

  it('changes from frame to frame', () => {
    const frames = fireFrames(10, 12, 3, seeded(5))
    expect(frames).toHaveLength(3)
    expect(frames[0]).not.toEqual(frames[1])
  })

  it('draws nothing when there is no heat', () => {
    const lines = drawFire(new Uint8Array(9), 3, 3)
    expect(lines).toEqual(['   ', '   ', '   '])
  })
})

describe('the aafire command', () => {
  it('prints a filmstrip of the frames it was asked for', async () => {
    const { ctx } = boot()
    const out = (await runLine('aafire -f 3 -r 8 -c 20 -s 1', ctx)).stdout ?? ''
    // Every frame is wrapped in a reveal region, so the pane can play them in order.
    expect(out.split('\x1b]5522;fade').length - 1).toBeGreaterThanOrEqual(3 * 8)
    expect(out).toContain('seed 1')
  })

  it('refuses a size a fire cannot be drawn in', async () => {
    const { ctx } = boot()
    expect((await runLine('aafire -r 2', ctx)).code).toBe(1)
    expect((await runLine('aafire -c 4', ctx)).code).toBe(1)
    expect((await runLine('aafire -f 0', ctx)).code).toBe(1)
    expect((await runLine('aafire -z', ctx)).stderr).toContain('invalid option')
  })
})
