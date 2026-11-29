import { FsError } from '../../kernel/vfs'
import { figlet, parseFont, FontError, type FigletFont } from '../figlet'
import type { ShellCtx } from '../context'
import type { CommandSpec } from './types'
import { errorMessage } from './helpers'

/**
 * `figlet`: the real thing, not a second banner.
 *
 * The font is a `.flf` in `/usr/share/figlet`, the format figlet has used since
 * 1991, so a font from any other machine drops in unchanged. `banner` stays as
 * the five-row sign font it always was; `figlet` is for when you want a
 * typeface, a width to wrap in, and a justification.
 */
const FONT_DIR = '/usr/share/figlet'
const DEFAULT_FONT = 'standard'

function fontNames(ctx: ShellCtx): string[] {
  try {
    return ctx.rt.fs
      .readdir(ctx.user, FONT_DIR)
      .filter((name) => name.endsWith('.flf'))
      .map((name) => name.slice(0, -'.flf'.length))
      .sort()
  } catch {
    return []
  }
}

/** Load a font by name or by path. A name is resolved inside FONT_DIR. */
function loadFont(ctx: ShellCtx, name: string): FigletFont {
  const path = name.includes('/') ? name : `${FONT_DIR}/${name}.flf`
  let text: string
  try {
    const node = ctx.rt.fs.read(ctx.user, path)
    if (node.encoding !== 'utf8') throw new FsError('EINVAL', 'binary file')
    text = node.content
  } catch (err) {
    const known = fontNames(ctx)
    const where = known.length ? `try -f ${known.join(', ')}` : 'no fonts are installed'
    const reason = err instanceof FsError && err.code === 'ENOENT' ? `no such font; ${where}` : errorMessage(err)
    throw new FsError('ENOENT', `${name}: ${reason}`)
  }
  try {
    return parseFont(name, text)
  } catch (err) {
    if (err instanceof FontError) throw new FsError('EINVAL', err.message)
    throw err
  }
}

export const figletCommands: CommandSpec[] = [
  {
    name: 'figlet',
    group: 'text',
    summary: 'set text in a big typeface from a font file',
    usage: 'figlet [-L] [-f font] [-w width] [-c|-l|-r] [-k] [text...]',
    manual: [
      'Lay text out in a FIGlet typeface. Each line of input becomes six rows of output.',
      '',
      '  figlet hello                 the standard font',
      '  figlet -f small hello        another font',
      '  figlet -L                    the fonts in /usr/share/figlet, and where they live',
      '  figlet -w 60 a long sentence wraps between words so it fits the pane',
      '  fortune | figlet             a proverb, set large',
      '',
      'With no text, the words come from the pipe.',
      '-f takes a font name (the file is <name>.flf) or a path.',
      '-w wraps; -c centres, -r right-aligns, -l left-aligns (the default).',
      '-k turns kerning off, so every glyph keeps its full width.',
      '',
      'The font is a real .flf file, so `cat /usr/share/figlet/standard.flf` shows the typeface itself, and a font from another machine works without a code change.',
    ].join('\n'),
    readsStdin: (args) => !args.some((arg) => !arg.startsWith('-')),
    run(ctx, args, stdin) {
      let font = DEFAULT_FONT
      let width = ctx.columns ? Math.max(20, ctx.columns - 1) : 0
      let justify: 'left' | 'center' | 'right' = 'left'
      let kern = true
      const words: string[] = []

      for (let i = 0; i < args.length; i++) {
        const arg = args[i] ?? ''
        if (arg === '-L' || arg === '--list') {
          const names = fontNames(ctx)
          if (!names.length) return { code: 1, stderr: 'figlet: no fonts in /usr/share/figlet\n' }
          const rows = names.map((name) => {
            const mark = name === DEFAULT_FONT ? '*' : ' '
            return `  ${mark} ${name.padEnd(12)}${FONT_DIR}/${name}.flf`
          })
          return { code: 0, stdout: `fonts:\n${rows.join('\n')}\n` }
        }
        if (arg === '-f' || arg === '--font') {
          font = args[++i] ?? ''
          if (!font) throw new FsError('EINVAL', 'figlet: option -f requires a font name')
          continue
        }
        if (arg === '-w' || arg === '--width') {
          const asked = Number(args[++i])
          if (!Number.isInteger(asked) || asked < 8) throw new FsError('EINVAL', 'figlet: -w needs a width of 8 or more')
          width = asked
          continue
        }
        if (arg === '-c' || arg === '--center') {
          justify = 'center'
          continue
        }
        if (arg === '-r' || arg === '--right') {
          justify = 'right'
          continue
        }
        if (arg === '-l' || arg === '--left') {
          justify = 'left'
          continue
        }
        if (arg === '-k' || arg === '--no-kern') {
          kern = false
          continue
        }
        if (arg === '--') {
          words.push(...args.slice(i + 1))
          break
        }
        if (arg.startsWith('-') && arg !== '-') throw new FsError('EINVAL', `figlet: invalid option -- ${arg.slice(1)}`)
        words.push(arg)
      }

      const said = words.length ? words.join(' ') : stdin.replace(/\s+$/, '')
      if (!said.trim()) return { code: 1, stderr: 'figlet: nothing to set; give it words or pipe something in\n' }

      let loaded: FigletFont
      try {
        loaded = loadFont(ctx, font)
      } catch (err) {
        return { code: 1, stderr: `figlet: ${errorMessage(err)}\n` }
      }

      const rows = figlet(loaded, said, { width, justify, kern })
      // Trailing blank rows are a property of the font, not of the text.
      while (rows.length && rows[rows.length - 1].trim() === '') rows.pop()
      if (!rows.length) return { code: 1, stderr: 'figlet: the font draws nothing for that text\n' }
      return { code: 0, stdout: `${rows.join('\n')}\n` }
    },
  },
]
