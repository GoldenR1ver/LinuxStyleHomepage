import { describe, expect, it } from 'vitest'
import { parseLines, typedCount, typeDuration, typewrite } from './ansi'

const anim = (text: string) => parseLines(text)[0]?.spans[0]?.anim

/**
 * The motion layer's contract is three promises: a rate the renderer can
 * honour, a duration the prompt will not wait out, and a reveal that only
 * ever grows. The cadence constants are a design choice, not a contract.
 */
describe('motion', () => {
  it('clamps the rate it is given', () => {
    expect(anim(typewrite('x', 1))?.rate).toBe(30)
    expect(anim(typewrite('x', 10_000))?.rate).toBe(240)
  })

  it('bounds the duration so the prompt never waits long', () => {
    expect(typeDuration(100_000, 90)).toBeLessThanOrEqual(1500)
    expect(typeDuration(10, 1)).toBeGreaterThan(0)
  })

  it('reveals monotonically and stops at the last character', () => {
    expect(typedCount(0, 100, 50)).toBe(0)
    expect(typedCount(100, 100, 50)).toBe(10)
    expect(typedCount(500, 100, 50)).toBe(50)
    expect(typedCount(9_999, 100, 50)).toBe(50)
  })
})
