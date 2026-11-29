import { FsError } from '../../kernel/vfs'
import type { CommandSpec } from './types'
import { errorMessage, resolvePath } from './helpers'

/**
 * `tiv`: print a picture in the terminal.
 *
 * The decoding is the page's job (see `ui/image.ts`), because the pixels are
 * behind a URL and only a browser can read them. All this does is decide the
 * size, ask the host, and print what comes back — so the shell still draws
 * nothing, and a terminal without a display says so instead of printing a
 * block of colour codes nobody can see.
 */
const IMAGE = /\.(png|jpg|jpeg|gif|webp|bmp|svg)$/i

/** A picture wider than the pane is not worth printing; a shorter one is a stamp. */
const ROW_DEFAULT = 22
const ROW_MAX = 60

export const imageCommands: CommandSpec[] = [
  {
    name: 'tiv',
    group: 'site',
    summary: 'print an image in the terminal',
    usage: 'tiv [-w cols] [-h rows] file',
    manual: [
      'Draw a picture with characters. Each cell is an upper half block whose top',
      'half is one pixel and whose bottom half is the next, so a 40x22 block holds',
      'an 80-pixel-tall picture at half the vertical resolution — the trick tiv and',
      'viu use, and the reason a photograph reads as a photograph.',
      '',
      '  -w  cells wide, default the pane width',
      '  -h  cells tall, default 22, at most 60',
      '',
      'The aspect ratio is kept: the shorter side decides the scale, so a portrait',
      'stays a portrait rather than stretching to the box.',
      '',
      'Nothing is downloaded and nothing is uploaded: the picture is already a file',
      'on this machine, and the cells are built in the page.',
      '',
      'A picture may also carry a script after its end marker (see `man exec`).',
      '`tiv` draws the picture and ignores the trailer; running the file runs the',
      'trailer. That is the whole point of a polyglot, and the reason to look before',
      'you run.',
    ].join('\n'),
    async run(ctx, args) {
      let cols = Math.max(10, (ctx.columns || 80) - 1)
      let rows = ROW_DEFAULT
      const files: string[] = []
      for (let i = 0; i < args.length; i++) {
        const arg = args[i] ?? ''
        if (arg === '-w' || arg === '--width') {
          const value = Number(args[++i])
          if (!Number.isInteger(value) || value < 4) throw new FsError('EINVAL', 'tiv: -w needs a column count of 4 or more')
          cols = Math.min(400, value)
          continue
        }
        if (arg === '-h' || arg === '--height') {
          const value = Number(args[++i])
          if (!Number.isInteger(value) || value < 2) throw new FsError('EINVAL', 'tiv: -h needs a row count of 2 or more')
          rows = Math.min(ROW_MAX, value)
          continue
        }
        if (arg === '--') {
          files.push(...args.slice(i + 1))
          break
        }
        if (arg.startsWith('-') && arg !== '-') throw new FsError('EINVAL', `tiv: invalid option -- ${arg.slice(1)}`)
        files.push(arg)
      }

      const name = files[0]
      if (!name) throw new FsError('EINVAL', 'tiv: usage: tiv [-w cols] [-h rows] file')
      if (files.length > 1) throw new FsError('EINVAL', 'tiv: one picture at a time')
      if (!IMAGE.test(name)) throw new FsError('EINVAL', `tiv: ${name}: not an image`)

      const host = ctx.host.image
      if (!host) return { code: 1, stderr: 'tiv: this terminal cannot draw images\n' }

      const path = resolvePath(ctx, name)
      let src: string | null = null
      let trailer = ''
      try {
        const node = ctx.rt.fs.read(ctx.user, path)
        if (node.encoding !== 'binary') return { code: 1, stderr: `tiv: ${name}: not an image\n` }
        src = node.url ?? null
        trailer = node.script ? `\nthis picture carries a script (${node.script.split('\n').filter((line) => line.trim() && !line.startsWith('#')).length} lines). tiv drew it; running the file would run that script.\n` : ''
      } catch (err) {
        return { code: 1, stderr: `tiv: ${name}: ${errorMessage(err)}\n` }
      }
      if (!src) return { code: 1, stderr: `tiv: ${name}: no image data behind this file\n` }

      const drawn = await host(src, cols, rows)
      if (!drawn) return { code: 1, stderr: `tiv: ${name}: the page could not decode it\n` }
      return { code: 0, stdout: `${drawn}\n${trailer}` }
    },
  },
]
