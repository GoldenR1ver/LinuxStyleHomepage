import { motion } from '../../kernel/text'
import { FsError } from '../../kernel/vfs'
import type { CommandSpec } from './types'

/**
 * `aafire`: the aalib demo, cut down to what a shell without a clock can do.
 *
 * aalib's fire is a heat field: the bottom row is always the hottest, each cell
 * above it takes the heat from below minus a random decay, and the field is
 * drawn through a character ramp. That algorithm needs no clock and no colour
 * support, so it survives here intact — what it loses is the loop. One call is
 * one filmstrip of `frames` frames, each revealed a line at a time, which is as
 * close to flickering as a command whose output is a single string can get.
 *
 * The random decay is the only thing that makes it look alive, and a random
 * number is the only thing that would make it untestable — so the decay comes
 * from a supplied generator, and `-s` pins it.
 */
const RAMP = [' ', '.', ':', '-', '=', '+', '*', '#', '%', '@']

/** Heat is 0..MAX; the ramp has ten steps, so the divisor is the step size. */
const HEAT_MAX = 36

/** A tiny deterministic generator, so `-s` makes a run repeatable. */
export function seeded(seed: number): () => number {
  // xorshift with a nonzero state, which is the whole requirement here.
  let state = (seed | 0) || 0x9e3779b9
  return () => {
    state ^= state << 13
    state ^= state >>> 17
    state ^= state << 5
    return ((state >>> 0) % 100_000) / 100_000
  }
}

/**
 * One step of the heat field, in place.
 *
 * The bottom row is the source. Every other cell reads *some* cell below it —
 * one column left or right at random — loses a little heat, and writes. The
 * sideways read is what makes the flames wave instead of rising as straight
 * columns, and going upward in one pass is what makes the fire rise at all.
 */
export function stepFire(field: Uint8Array, rows: number, cols: number, rng: () => number): void {
  for (let col = 0; col < cols; col++) {
    field[(rows - 1) * cols + col] = HEAT_MAX
  }
  // The loss per row is scaled to the box, so a tall fire and a short one both
  // burn out about two thirds of the way up instead of filling the frame.
  const span = Math.max(1, HEAT_MAX / Math.max(1, rows * 0.62))
  for (let row = 0; row < rows - 1; row++) {
    for (let col = 0; col < cols; col++) {
      // A drift of one column, a third of the time, either way.
      const drift = rng() < 0.34 ? (rng() < 0.5 ? -1 : 1) : 0
      const from = Math.min(cols - 1, Math.max(0, col + drift))
      const below = field[(row + 1) * cols + from] ?? 0
      const decay = Math.floor(rng() * span * 2)
      field[row * cols + col] = Math.max(0, below - decay)
    }
  }
}

/** Draw a field through the ramp. */
export function drawFire(field: Uint8Array, rows: number, cols: number): string[] {
  const step = HEAT_MAX / (RAMP.length - 1)
  const lines: string[] = []
  for (let row = 0; row < rows; row++) {
    let line = ''
    for (let col = 0; col < cols; col++) {
      const heat = field[row * cols + col] ?? 0
      line += RAMP[Math.min(RAMP.length - 1, Math.max(0, Math.round(heat / step)))] ?? ' '
    }
    lines.push(line)
  }
  return lines
}

/**
 * `frames` frames of a fire that is already burning.
 *
 * The field is warmed for a few steps before the first frame is handed out, so
 * the opening frame looks like fire and not like an empty box filling up.
 */
export function fireFrames(rows: number, cols: number, frames: number, rng: () => number): string[][] {
  const field = new Uint8Array(rows * cols)
  for (let i = 0; i < 8; i++) stepFire(field, rows, cols, rng)
  const out: string[][] = []
  for (let i = 0; i < frames; i++) {
    stepFire(field, rows, cols, rng)
    out.push(drawFire(field, rows, cols))
  }
  return out
}

/** Colour a fire line by how hot it is, which is how aafire gets its glow. */
function glow(line: string): string {
  if (!/[#%*+=]/.test(line)) return `\x1b[31m${line}\x1b[0m`
  if (!/[%@]/.test(line)) return `\x1b[91m${line}\x1b[0m`
  return `\x1b[93m${line}\x1b[0m`
}

export const fireCommands: CommandSpec[] = [
  {
    name: 'aafire',
    group: 'text',
    summary: 'a fire in characters',
    usage: 'aafire [-f frames] [-r rows] [-c cols] [-s seed]',
    manual: [
      'The aalib demo, as close as a command that returns one string can get.',
      '',
      'It prints a filmstrip: each frame is drawn line by line, so the pane reads',
      'them in order and the fire looks like it is moving. Press a key to finish',
      'the reveal early.',
      '',
      '  -f  frames, default 4',
      '  -r  rows, default 12',
      '  -c  columns, default the pane width, at most 100',
      '  -s  a seed; the same seed draws the same fire, which is how it is tested',
      '',
      'There is no loop and no timer: this shell prints a whole command at once,',
      'so an animation has to be a strip of frames. `matrix` is the same trick,',
      'one frame instead of many.',
    ].join('\n'),
    run(ctx, args) {
      // Three frames by default: each one is a whole screen of characters, and
      // the pane is scrolled by every one of them.
      let frames = 4
      let rows = 12
      let cols = Math.max(24, Math.min(88, (ctx.columns || 80) - 1))
      let seed = Math.floor(Math.random() * 1_000_000)

      for (let i = 0; i < args.length; i++) {
        const arg = args[i] ?? ''
        const value = () => Number(args[++i])
        if (arg === '-f' || arg === '--frames') {
          frames = value()
          continue
        }
        if (arg === '-r' || arg === '--rows') {
          rows = value()
          continue
        }
        if (arg === '-c' || arg === '--cols') {
          cols = value()
          continue
        }
        if (arg === '-s' || arg === '--seed') {
          seed = value()
          continue
        }
        throw new FsError('EINVAL', `aafire: invalid option -- ${arg.replace(/^-+/, '')}`)
      }

      if (!Number.isInteger(frames) || frames < 1) throw new FsError('EINVAL', 'aafire: -f needs a frame count of 1 or more')
      if (!Number.isInteger(rows) || rows < 4 || rows > 40) throw new FsError('EINVAL', 'aafire: -r needs 4 to 40 rows')
      if (!Number.isInteger(cols) || cols < 16 || cols > 100) throw new FsError('EINVAL', 'aafire: -c needs 16 to 100 columns')

      const strip = fireFrames(rows, Math.min(cols, 100), Math.min(frames, 16), seeded(seed))
      const out: string[] = ['']
      for (const frame of strip) {
        // Each frame is a separate fade region, so the strip reads in order.
        for (const line of frame) out.push(motion('fade', 24, glow(line)))
        out.push('')
      }
      out.push(`\x1b[2maafire: ${strip.length} frames, seed ${seed}. No key needed; the fire is a filmstrip.\x1b[0m`)
      out.push('')
      return { code: 0, stdout: `${out.join('\n')}\n` }
    },
  },
]
