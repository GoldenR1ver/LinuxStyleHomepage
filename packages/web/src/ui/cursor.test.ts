import { describe, expect, it } from 'vitest'
import { REPEL_RADIUS, REPEL_SHRINK, REPEL_STRENGTH, repelVector } from './cursor'

/**
 * The field is a gesture, so its contract is shape rather than numbers: rest
 * outside the radius, a push that only grows as the pointer nears, and a
 * continuous edge so a glyph never jumps.
 */
describe('editorial repel field', () => {
  it('leaves a letter at rest when the pointer is out of reach', () => {
    expect(repelVector(0, 0, REPEL_RADIUS, 0)).toEqual({ x: 0, y: 0, scale: 1 })
    expect(repelVector(0, 0, 400, 0)).toEqual({ x: 0, y: 0, scale: 1 })
  })

  it('pushes away from the pointer and shrinks as it gets closer', () => {
    const near = repelVector(0, 0, 10, 0)
    const far = repelVector(0, 0, REPEL_RADIUS - 1, 0)
    expect(near.x).toBeGreaterThan(0)
    expect(near.y).toBe(0)
    expect(near.x).toBeLessThanOrEqual(REPEL_STRENGTH)
    expect(near.x).toBeGreaterThan(far.x)
    expect(near.scale).toBeLessThan(far.scale)
    expect(far.scale).toBeLessThan(1)
    expect(near.scale).toBeGreaterThanOrEqual(1 - REPEL_SHRINK)
  })

  it('starts at zero on the edge instead of jumping', () => {
    const edge = repelVector(0, 0, REPEL_RADIUS - 0.001, 0)
    expect(edge.x).toBeGreaterThan(0)
    expect(edge.x).toBeLessThan(0.01)
    expect(edge.scale).toBeGreaterThan(0.999)
  })

  it('points along the line from the pointer to the letter', () => {
    const diagonal = repelVector(0, 0, 30, 40)
    const push = REPEL_STRENGTH * (1 - 50 / REPEL_RADIUS)
    expect(diagonal.x).toBeCloseTo(30 / 50 * push, 6)
    expect(diagonal.y).toBeCloseTo(40 / 50 * push, 6)
  })
})
