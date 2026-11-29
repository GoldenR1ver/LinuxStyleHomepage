import { displayWidth, padEndDisplay, stripAll } from '../../kernel/text'
import { FsError } from '../../kernel/vfs'
import type { ShellCtx } from '../context'
import type { CommandResult } from '../context'
import type { CommandSpec } from './types'
import { errorMessage } from './helpers'

/**
 * The toys: cowsay, fortune, lolcat.
 *
 * Both cowsay and fortune read their material from the filesystem, not from a
 * table in this file, which is the same rule the rest of the machine follows:
 * if a reader should be able to add a cow or a proverb, that has to be a file.
 * It also means `cat /usr/share/fortune/tao.fortune` explains where a quote
 * came from.
 */
const COW_DIR = '/usr/share/cowsay'
const FORTUNE_DIR = '/usr/share/fortune'

/** A bubble wider than this is a wall of text; a cow cannot hold it. */
const BUBBLE_MAX = 48
const BUBBLE_DEFAULT = 36

/** The bubble a cow speaks with. A thought bubble uses parens on every row. */
interface Bubble {
  think: boolean
}

export const funCommands: CommandSpec[] = [
  {
    name: 'cowsay',
    group: 'text',
    summary: 'a cow says what you give it',
    usage: 'cowsay [-l] [-f cow] [-e eyes] [-T tongue] [-W width] [text...]',
    manual: [
      'Draw a cow saying the text. With no text on the line, the cow says whatever comes through the pipe, which is what makes `fortune | cowsay` work:',
      '',
      '  fortune | cowsay',
      '  cat quote.txt | cowsay -f tux',
      '  echo "hello" | cowsay -W 20',
      '',
      '-l lists the cows in /usr/share/cowsay. -f picks one by name (the file is <name>.cow) or by path. -e sets the eyes, -T the tongue, -W the width of the bubble in cells.',
      'A Chinese character is two cells, so the bubble stays a rectangle even when the cow speaks in 中文.',
      'The art is a file. Add /usr/share/cowsay/my.cow and `cowsay -f my` works at once.',
    ].join('\n'),
    readsStdin: (args) => !args.some((arg) => !arg.startsWith('-')),
    run(ctx, args, stdin) {
      return speak(ctx, args, stdin, false)
    },
  },
  {
    name: 'cowthink',
    group: 'text',
    summary: 'a cow thinks what you give it',
    usage: 'cowthink [-l] [-f cow] [-e eyes] [-T tongue] [-W width] [text...]',
    manual: 'cowsay with a thought bubble: parens instead of angle brackets, and the tail becomes a row of small circles. Same flags, same files.',
    readsStdin: (args) => !args.some((arg) => !arg.startsWith('-')),
    run(ctx, args, stdin) {
      return speak(ctx, args, stdin, true)
    },
  },
  {
    name: 'fortune',
    group: 'text',
    summary: 'print a proverb from /usr/share/fortune',
    usage: 'fortune [-l] [-f file] [-s] [index]',
    manual: [
      'Print one entry from the proverb files in /usr/share/fortune, picked at random.',
      '',
      '  fortune                  one at random, from every file',
      '  fortune -l               the files, with how many entries each holds',
      '  fortune -f tao           only from tao.fortune',
      '  fortune 2                the third entry, in the order -l prints; stable, so you can cite one',
      '  fortune -s               short entries only, the way fortune -s does',
      '',
      'Entries are separated by a line holding a single %. A # line is a comment.',
      'The classic pairing:  fortune | cowsay',
    ].join('\n'),
    run(ctx, args) {
      return fortune(ctx, args)
    },
  },
  {
    name: 'lolcat',
    group: 'text',
    summary: 'paint what it is given in rainbow colours',
    usage: 'lolcat [-f N] [-S N] [-p] [-i] [file...]',
    manual: [
      'Colour every character of the input, cycling through the palette. With no file it reads the pipe, which is the shape every example uses:',
      '',
      '  fortune | lolcat',
      '  fortune | cowsay | lolcat',
      '  ls | lolcat',
      '  lolcat /home/owner/development-log.md',
      '',
      '  -f N   hue frequency: how many characters one colour lasts (default 1)',
      '  -S N   spread: each line starts N steps further along, so stripes do not line up',
      '  -p     pastel: the bright half of the palette only',
      '  -i     invert: the palette backwards',
      '',
      'It only ever adds SGR colour, so a redirect to a file keeps the escape codes and a pager shows them as colour. Nothing else changes: the text out is the text in.',
      'There is no -a for animation: this shell prints a whole command at once, so nothing can flicker. `sl` and `aafire` explain the same limit.',
    ].join('\n'),
    readsStdin: (args) => !args.some((arg) => !arg.startsWith('-')),
    run(ctx, args, stdin) {
      let frequency = 1
      let spread = 0
      let pastel = false
      let invert = false
      const files: string[] = []
      for (let i = 0; i < args.length; i++) {
        const arg = args[i] ?? ''
        if (arg === '-f' || arg === '--frequency') {
          const value = Number(args[++i])
          if (!Number.isFinite(value) || value <= 0) throw new FsError('EINVAL', 'lolcat: -f needs a positive number')
          frequency = value
          continue
        }
        if (arg === '-S' || arg === '--spread') {
          const value = Number(args[++i])
          if (!Number.isFinite(value)) throw new FsError('EINVAL', 'lolcat: -S needs a number')
          spread = value
          continue
        }
        if (arg === '-p' || arg === '--pastel') {
          pastel = true
          continue
        }
        if (arg === '-i' || arg === '--invert') {
          invert = true
          continue
        }
        if (arg === '--') {
          files.push(...args.slice(i + 1))
          break
        }
        if (arg.startsWith('-') && arg !== '-') throw new FsError('EINVAL', `lolcat: invalid option -- ${arg.slice(1)}`)
        files.push(arg)
      }

      const text = files.length
        ? files
            .map((file) => {
              const node = ctx.rt.fs.read(ctx.user, file)
              if (node.encoding !== 'utf8') throw new FsError('EINVAL', `${file}: binary file`)
              return node.content
            })
            .join('')
        : stdin
      if (!text) return { code: 0, stdout: '' }
      return { code: 0, stdout: paint(text, { frequency, spread, pastel, invert }) }
    },
  },
]

/** The palette lolcat cycles: the bright six, then the deep six. */
const RAINBOW = [91, 93, 92, 96, 94, 95, 31, 33, 32, 36, 34, 35]
const PASTEL = [91, 93, 92, 96, 94, 95]

interface Paint {
  frequency: number
  spread: number
  pastel: boolean
  invert: boolean
}

function paint(text: string, options: Paint): string {
  const palette = options.pastel ? PASTEL : RAINBOW
  let out = ''
  let cell = 0
  let line = 0
  for (const char of text) {
    if (char === '\n') {
      out += '\n'
      line += 1
      // A new line restarts the hue, offset by the spread, so two lines do not
      // start on the same colour.
      cell = 0
      continue
    }
    const step = Math.floor(cell * options.frequency + line * options.spread)
    const index = ((step % palette.length) + palette.length) % palette.length
    const position = options.invert ? palette.length - 1 - index : index
    const colour = palette[position] ?? 91
    out += `\x1b[${colour}m${char}`
    // One colour per cell, so a wide character advances the palette twice and
    // the stripes stay even across a Chinese line.
    cell += displayWidth(char)
  }
  return `${out}\x1b[0m`
}

/**
 * Wrap text to a cell width, preferring a space break and falling back to a
 * hard break. `displayWidth` is the measure, so 中文 wraps by cells and not by
 * code points: a full-width character is two cells and a line of them is half
 * as long as it looks.
 */
export function wrapCells(text: string, width: number): string[] {
  const out: string[] = []
  for (const raw of text.split('\n')) {
    let line = ''
    let lastSpace = -1
    for (const char of raw) {
      if (line && displayWidth(line + char) > width) {
        if (lastSpace > 0) {
          out.push(line.slice(0, lastSpace).trimEnd())
          line = line.slice(lastSpace + 1)
        } else {
          out.push(line.trimEnd())
          line = ''
        }
        lastSpace = -1
      }
      if (char === ' ') lastSpace = line.length
      line += char
    }
    out.push(line.trimEnd())
  }
  return out
}

/** One line inside a bubble, padded to the column and fenced by the border. */
function bubbleRow(text: string, width: number, left: string, right: string): string {
  return `${left} ${padEndDisplay(text, width)} ${right}`
}

function bubble(text: string, width: number, kind: Bubble): string[] {
  const lines = wrapCells(text, width)
  const inner = Math.max(0, ...lines.map((line) => displayWidth(line)))
  const rows: string[] = [` ${'_'.repeat(inner + 2)} `]
  if (kind.think) {
    for (const line of lines) rows.push(bubbleRow(line, inner, '(', ')'))
  } else if (lines.length === 1) {
    rows.push(bubbleRow(lines[0] ?? '', inner, '<', '>'))
  } else {
    lines.forEach((line, index) => {
      const left = index === 0 ? '/' : index === lines.length - 1 ? '\\' : '|'
      const right = index === 0 ? '\\' : index === lines.length - 1 ? '/' : '|'
      rows.push(bubbleRow(line, inner, left, right))
    })
  }
  rows.push(` ${'-'.repeat(inner + 2)} `)
  return rows
}

/** The cow names on this machine, without the extension, sorted. */
function cowNames(ctx: ShellCtx): string[] {
  try {
    return ctx.rt.fs
      .readdir(ctx.user, COW_DIR)
      .filter((name) => name.endsWith('.cow'))
      .map((name) => name.slice(0, -'.cow'.length))
      .sort()
  } catch {
    return []
  }
}

function readCow(ctx: ShellCtx, name: string): { art: string } {
  const path = name.includes('/') ? name : `${COW_DIR}/${name}.cow`
  try {
    const node = ctx.rt.fs.read(ctx.user, path)
    if (node.encoding !== 'utf8') throw new FsError('EINVAL', `${name}: binary file`)
    return { art: node.content }
  } catch {
    const known = cowNames(ctx)
    const where = known.length ? `try -f ${known.join(', ')}` : 'no cows are installed'
    throw new FsError('ENOENT', `${name}: no such cow; ${where}`)
  }
}

/** Fill in the three placeholders. A `#` line is a note to the reader, not art. */
function paintCow(art: string, eyes: string, tongue: string, thoughts: string): string[] {
  return art
    .split('\n')
    .filter((line) => !line.trimStart().startsWith('#'))
    .map((line) =>
      line
        .replaceAll('$eyes', eyes)
        .replaceAll('$tongue', tongue)
        .replaceAll('$thoughts', thoughts),
    )
}

function speak(ctx: ShellCtx, args: string[], stdin: string, think: boolean): CommandResult {
  let cow = 'default'
  let eyes = 'oo'
  let tongue = '  '
  let width = Math.min(BUBBLE_MAX, Math.max(12, Math.min(BUBBLE_DEFAULT, ctx.columns ? ctx.columns - 8 : BUBBLE_DEFAULT)))
  const words: string[] = []

  for (let i = 0; i < args.length; i++) {
    const arg = args[i] ?? ''
    if (arg === '-l' || arg === '--list') {
      const names = cowNames(ctx)
      if (!names.length) return { code: 1, stderr: 'cowsay: no cows in /usr/share/cowsay\n' }
      return { code: 0, stdout: `cows available:\n${names.join(' ')}\n` }
    }
    if (arg === '-f' || arg === '--cow') {
      cow = args[++i] ?? ''
      if (!cow) throw new FsError('EINVAL', 'cowsay: option -f requires a cow name')
      continue
    }
    if (arg === '-e' || arg === '--eyes') {
      eyes = args[++i] ?? eyes
      continue
    }
    if (arg === '-T' || arg === '--tongue') {
      tongue = args[++i] ?? tongue
      continue
    }
    if (arg === '-W' || arg === '--wrap') {
      const asked = Number(args[++i])
      if (!Number.isFinite(asked) || asked < 2) throw new FsError('EINVAL', 'cowsay: -W needs a width of at least 2')
      width = Math.min(200, Math.round(asked))
      continue
    }
    if (arg === '--') {
      words.push(...args.slice(i + 1))
      break
    }
    if (arg.startsWith('-') && arg !== '-') throw new FsError('EINVAL', `cowsay: invalid option -- ${arg.slice(1)}`)
    words.push(arg)
  }

  const said = words.length ? words.join(' ') : stripAll(stdin).trimEnd()
  if (!said.trim()) {
    return { code: 1, stderr: 'cowsay: nothing to say; give it words or pipe something in\n' }
  }

  let painted: string[]
  try {
    // A thought bubble keeps the eyes and the tongue; only the tail becomes a
    // row of small circles, which is the whole difference between the two.
    painted = paintCow(readCow(ctx, cow).art, eyes, tongue, think ? 'o' : '\\')
  } catch (err) {
    return { code: 1, stderr: `cowsay: ${errorMessage(err)}\n` }
  }

  const rows = [...bubble(said, width, { think }), ...painted]
  return { code: 0, stdout: `${rows.join('\n')}\n` }
}

/** `fortune`: read the files, split on `%`, print one. */
interface Pool {
  file: string
  text: string
}

function fortuneFiles(ctx: ShellCtx): { name: string; path: string }[] {
  try {
    return ctx.rt.fs
      .readdir(ctx.user, FORTUNE_DIR)
      .filter((name) => name.endsWith('.fortune'))
      .sort()
      .map((name) => ({ name: name.slice(0, -'.fortune'.length), path: `${FORTUNE_DIR}/${name}` }))
  } catch {
    return []
  }
}

function readFortune(ctx: ShellCtx, path: string): string {
  const node = ctx.rt.fs.read(ctx.user, path)
  if (node.encoding !== 'utf8') throw new FsError('EINVAL', `${path}: binary file`)
  return node.content
}

/** Split a fortune file into entries. A `%` line separates; `#` lines are notes. */
export function fortuneEntries(text: string): string[] {
  const entries: string[] = []
  let current: string[] = []
  const flush = () => {
    const body = current.join('\n').trim()
    if (body) entries.push(body)
    current = []
  }
  for (const line of text.split(/\r?\n/)) {
    if (line.trim() === '%') {
      flush()
      continue
    }
    if (line.trimStart().startsWith('#')) continue
    current.push(line)
  }
  flush()
  return entries
}

function fortune(ctx: ShellCtx, args: string[]): CommandResult {
  const files = fortuneFiles(ctx)
  if (!files.length) return { code: 1, stderr: 'fortune: no files in /usr/share/fortune\n' }

  const pools: Pool[] = []
  for (const file of files) {
    try {
      for (const text of fortuneEntries(readFortune(ctx, file.path))) pools.push({ file: file.name, text })
    } catch {
      /* a file that cannot be read is skipped, not fatal */
    }
  }

  let source: string | null = null
  let index: number | null = null
  let shortOnly = false
  for (let i = 0; i < args.length; i++) {
    const arg = args[i] ?? ''
    if (arg === '-l' || arg === '--list') {
      const rows = files.map((file) => {
        let count = 0
        try {
          count = fortuneEntries(readFortune(ctx, file.path)).length
        } catch {
          count = 0
        }
        return `  ${padEndDisplay(file.name, 14)}${count} ${count === 1 ? 'entry' : 'entries'}   ${file.path}`
      })
      return { code: 0, stdout: `fortunes:\n${rows.join('\n')}\n` }
    }
    if (arg === '-s' || arg === '--short') {
      shortOnly = true
      continue
    }
    if (arg === '-f' || arg === '--file') {
      source = args[++i] ?? ''
      if (!source) throw new FsError('EINVAL', 'fortune: option -f requires a file name')
      continue
    }
    if (/^\d+$/.test(arg)) {
      index = Number(arg)
      continue
    }
    throw new FsError('EINVAL', `fortune: invalid argument -- ${arg}`)
  }

  let chosen = pools
  if (source) {
    const name = source.replace(/\.fortune$/, '').replace(/^.*\//, '')
    chosen = pools.filter((pool) => pool.file === name)
    if (!chosen.length) {
      return { code: 1, stderr: `fortune: ${source}: no such file; try fortune -l\n` }
    }
  }
  if (shortOnly) {
    const short = chosen.filter((pool) => !pool.text.includes('\n'))
    if (short.length) chosen = short
  }
  if (!chosen.length) return { code: 1, stderr: 'fortune: that selection is empty\n' }

  const pick = index === null ? Math.floor(Math.random() * chosen.length) : index
  const entry = chosen[pick]
  if (!entry) return { code: 1, stderr: `fortune: ${pick}: out of range; there are ${chosen.length}\n` }
  return { code: 0, stdout: `${entry.text}\n` }
}
