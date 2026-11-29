import { displayWidth, motion, padEndDisplay, stripLinks } from '../../kernel/text'
import type { CommandSpec } from './types'

/**
 * Commands that paint.
 *
 * The renderer already understands three things a plain string cannot say:
 * colour (SGR), a link that runs a command (OSC 8), and a reveal (OSC 5522).
 * `anim` and `banner` are the two ways a script reaches the last one, so a
 * batch file can put on a show without a single line of JavaScript.
 *
 * Nothing here draws pixels: every command returns text, and the pane decides
 * what a frame looks like.
 */

/**
 * A five-row block font, four columns wide per glyph, with one blank column
 * between letters. `#` is a filled cell; a space is empty. Uppercase only,
 * because a banner reads as a sign, and signs are set in capitals.
 */
const FONT: Record<string, string[]> = {
  A: [' ## ', '#  #', '####', '#  #', '#  #'],
  B: ['### ', '#  #', '### ', '#  #', '### '],
  C: [' ###', '#   ', '#   ', '#   ', ' ###'],
  D: ['### ', '#  #', '#  #', '#  #', '### '],
  E: ['####', '#   ', '### ', '#   ', '####'],
  F: ['####', '#   ', '### ', '#   ', '#   '],
  G: [' ###', '#   ', '# ##', '#  #', ' ###'],
  H: ['#  #', '#  #', '####', '#  #', '#  #'],
  I: ['####', '  # ', '  # ', '  # ', '####'],
  J: ['####', '   #', '   #', '#  #', ' ## '],
  K: ['#  #', '# # ', '##  ', '# # ', '#  #'],
  L: ['#   ', '#   ', '#   ', '#   ', '####'],
  M: ['#   #', '## ##', '# # #', '#   #', '#   #'],
  N: ['#   #', '##  #', '# # #', '#  ##', '#   #'],
  O: [' ## ', '#  #', '#  #', '#  #', ' ## '],
  P: ['### ', '#  #', '### ', '#   ', '#   '],
  Q: [' ## ', '#  #', '#  #', '# ##', ' ####'],
  R: ['### ', '#  #', '### ', '# # ', '#  #'],
  S: [' ###', '#   ', ' ## ', '   #', '### '],
  T: ['####', '  # ', '  # ', '  # ', '  # '],
  U: ['#  #', '#  #', '#  #', '#  #', ' ## '],
  V: ['#   #', '#   #', '#   #', ' # # ', '  #  '],
  W: ['#   #', '#   #', '# # #', '## ##', '#   #'],
  X: ['#   #', ' # # ', '  #  ', ' # # ', '#   #'],
  Y: ['#   #', ' # # ', '  #  ', '  #  ', '  #  '],
  Z: ['####', '   #', '  # ', ' #  ', '####'],
  '0': [' ## ', '#  #', '#  #', '#  #', ' ## '],
  '1': [' #  ', '##  ', ' #  ', ' #  ', '####'],
  '2': ['### ', '   #', ' ## ', '#   ', '####'],
  '3': ['### ', '   #', ' ## ', '   #', '### '],
  '4': ['#  #', '#  #', '####', '   #', '   #'],
  '5': ['####', '#   ', '### ', '   #', '### '],
  '6': [' ###', '#   ', '### ', '#  #', ' ## '],
  '7': ['####', '   #', '  # ', ' #  ', ' #  '],
  '8': [' ## ', '#  #', ' ## ', '#  #', ' ## '],
  '9': [' ## ', '#  #', ' ###', '   #', '### '],
  ' ': ['  ', '  ', '  ', '  ', '  '],
  '-': ['    ', '    ', '####', '    ', '    '],
  '.': ['   ', '   ', '   ', '   ', ' # '],
  '!': [' # ', ' # ', ' # ', '   ', ' # '],
  '?': ['### ', '   #', ' ## ', '    ', ' #  '],
}

/** One word as five rows. A character the font does not carry becomes a blank. */
function glyphRow(word: string, row: number): string {
  const cells: string[] = []
  for (const char of word.toUpperCase()) {
    const glyph = FONT[char] ?? FONT[' '] ?? ['  ']
    cells.push(glyph[row] ?? '')
  }
  // `padEndDisplay` is not needed inside a glyph: every cell is ASCII and fixed width.
  return cells.join(' ')
}

export const artCommands: CommandSpec[] = [
  {
    name: 'banner',
    group: 'text',
    summary: 'print text as block letters',
    usage: 'banner [-a] text...',
    manual:
      'Set a word in the five-row block font, which is this machine\'s figlet: the same job a bigger typeface does on a desk, done in cells. -a animates the result with `anim fade`, which is how a script makes a title appear. Uppercase, digits and a little punctuation are carried; anything else becomes a space, so a stray character cannot break the shape.',
    run(_ctx, args) {
      const animate = args.includes('-a')
      const words = args.filter((arg) => arg !== '-a')
      const text = words.join(' ')
      if (!text) return { code: 1, stderr: 'banner: usage: banner [-a] text...\n' }
      const rows: string[] = []
      for (let row = 0; row < 5; row++) rows.push(glyphRow(text, row).replace(/\s+$/, ''))
      const body = rows.join('\n')
      return { code: 0, stdout: animate ? `${motion('fade', 40, body)}\n` : `${body}\n` }
    },
  },
  {
    name: 'anim',
    group: 'text',
    summary: 'print text that the page reveals',
    usage: 'anim [type|fade] [-r rate] text...',
    manual: [
      'Wrap text in a motion region. `type` (the default) reveals it a character at a time, at the given characters per second; `fade` staggers it line by line, which is what makes a block of art appear in order.',
      '-r sets the rate. A type rate is clamped to 30..240, a fade step to 20..160, and no reveal holds the prompt longer than 1.5 seconds, so a long block compresses instead of stalling.',
      'The markers are stripped from a pipe, a redirect and a file, so an animation is only ever a screen effect.',
      '  anim type "loading…"',
      '  anim fade -r 40 "one\\ntwo"',
      'A keypress or a click finishes the reveal at once.',
    ].join('\n'),
    run(_ctx, args) {
      const rest: string[] = []
      let mode: 'type' | 'fade' = 'type'
      let rate = 90
      for (let i = 0; i < args.length; i++) {
        const arg = args[i] ?? ''
        if (arg === 'type' || arg === 'fade') mode = arg
        else if (arg === '-r') rate = Number(args[++i] ?? '')
        else rest.push(arg)
      }
      const text = rest.join(' ')
      if (!text) return { code: 1, stderr: 'anim: usage: anim [type|fade] [-r rate] text...\n' }
      // `\n` in an argument is a real newline, so a script can animate a block
      // without embedding a literal line break in one token.
      const body = text.replace(/\\n/g, '\n')
      return { code: 0, stdout: `${motion(mode, rate, body)}\n` }
    },
  },
  {
    name: 'frame',
    group: 'text',
    summary: 'draw a box around text',
    usage: 'frame text...',
    manual: 'Draw a single-line box sized to the text. Useful for a script that wants a heading without a second tool.',
    run(_ctx, args) {
      const text = args.join(' ')
      if (!text) return { code: 1, stderr: 'frame: usage: frame text...\n' }
      const plain = stripLinks(text)
      const width = Math.max(2, Math.min(120, displayWidth(plain)))
      const top = `╔${'═'.repeat(width + 2)}╗`
      const mid = `║ ${padEndDisplay(plain, width)} ║`
      const bottom = `╚${'═'.repeat(width + 2)}╝`
      return { code: 0, stdout: `${top}\n${mid}\n${bottom}\n` }
    },
  },
]
