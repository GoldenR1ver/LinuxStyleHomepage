import { lookupUser, parseGroup } from '../../kernel/accounts'
import { applyMode, formatMode } from '../../kernel/policy'
import { basename, isInside } from '../../kernel/path'
import { displayWidth, padEndDisplay } from '../../kernel/text'
import { FsError } from '../../kernel/vfs'
import { MAX_FILE_BYTES, MAX_UPLOAD_BYTES, type Stat } from '../../kernel/types'
import { stripLinks } from '../../kernel/text'
import type { ShellCtx } from '../context'
import { matchGlob } from '../glob'
import type { PickedFile } from '../context'
import type { CommandSpec } from './types'
import { errorMessage, flags, joinPath, link, linkPath, openCommand, resolvePath, splitLines, writeFile } from './helpers'

const RESET = '\x1b[0m'
const BLUE = '\x1b[34m'
/**
 * Executables are marked by weight, not by slot 32: the palette's green is a
 * highlight colour and would vanish as text on the white page.
 */
const BOLD = '\x1b[1m'
/** cat prints these as a page; everything else keeps the terminal's monospace grid. */
const PROSE_FILE = /\.(md|txt)$/i

/*
 * One glyph per format, for `ls`. Every value is a single code point inside the
 * emoji block, so displayWidth counts it as two cells and the columns stay even.
 * A name with no extension, or an extension not listed here, gets ICON_FILE.
 *
 * Every glyph here has Emoji_Presentation=Yes. A symbol such as the hammer and
 * wrench defaults to the *text* presentation: it inherits the foreground colour,
 * so in the light style it is a thin dark mark and in the dark style a thin pale
 * one. That is the same code point looking like a different glyph in each style,
 * which is why this table sticks to emoji-first characters.
 */
const ICON_FILE = '📄'
const ICON_DIR = '📁'
const ICON_EXEC = '🔧'
const ICON: Record<string, string> = {
  md: '📝',
  txt: '📄',
  log: '🧾',
  pdf: '📕',
  json: '🧩',
  csv: '📊',
  yml: '🧰',
  yaml: '🧰',
  html: '🌐',
  pptx: '🎬',
  png: '📷',
  jpg: '📷',
  jpeg: '📷',
  gif: '📷',
  webp: '📷',
  zip: '📦',
  gz: '📦',
}

function iconFor(name: string, stat: Stat): string {
  if (stat.type === 'dir') return ICON_DIR
  if (executable(stat.mode)) return ICON_EXEC
  const cut = name.lastIndexOf('.')
  const ext = cut < 0 ? '' : name.slice(cut + 1).toLowerCase()
  return ICON[ext] ?? ICON_FILE
}

export const fileCommands: CommandSpec[] = [
  {
    name: 'pwd',
    group: 'file',
    summary: 'print working directory',
    usage: 'pwd',
    manual: 'Print the current directory.',
    run: (ctx) => ({ code: 0, stdout: `${ctx.cwd}\n` }),
  },
  {
    name: 'cd',
    group: 'file',
    summary: 'change directory',
    usage: 'cd [dir|-]',
    manual: 'With no argument, enter $HOME. cd - returns to the previous directory.',
    run(ctx, args) {
      if (args.length > 1) throw new FsError('EINVAL', 'too many arguments')
      const spec = args[0]
      const next = !spec ? ctx.env.HOME || '/' : spec === '-' ? ctx.env.OLDPWD || ctx.cwd : resolvePath(ctx, spec)
      const stat = ctx.rt.fs.stat(ctx.user, next)
      if (stat.type !== 'dir') throw new FsError('ENOTDIR', `${spec || next}: Not a directory`)
      if (!ctx.rt.fs.allows(ctx.user, stat.path, 1)) throw new FsError('EACCES', 'Permission denied')
      ctx.env.OLDPWD = ctx.cwd
      ctx.cwd = stat.path
      ctx.env.PWD = stat.path
      return { code: 0 }
    },
  },
  {
    name: 'ls',
    group: 'file',
    summary: 'list directory',
    usage: 'ls [-lan] [path...]',
    manual:
      'List files. -l is long format, -a shows dotfiles, -n prints names without the format glyph. .gitkeep stays hidden.',
    run(ctx, args) {
      const { set, rest } = flags(args, 'lan')
      const icons = !set.has('n')
      const targets = rest.length ? rest : ['.']
      const blocks: string[] = []
      for (const target of targets) {
        const path = resolvePath(ctx, target)
        const stat = ctx.rt.fs.stat(ctx.user, path)
        if (stat.type === 'file') {
          blocks.push(
            set.has('l') ? longEntry(ctx, path, basename(path), icons) : paint(ctx, path, basename(path), icons),
          )
          continue
        }
        const names = ctx.rt.fs
          .readdir(ctx.user, path)
          .filter((name) => set.has('a') || !name.startsWith('.'))
        if (targets.length > 1) blocks.push(`${target}:`)
        if (set.has('l')) blocks.push(names.map((name) => longEntry(ctx, joinPath(path, name), name, icons)).join('\n'))
        else blocks.push(columnize(names.map((name) => paint(ctx, joinPath(path, name), name, icons)), ctx.columns))
      }
      const text = blocks.filter((block) => block !== '').join('\n')
      return { code: 0, stdout: text ? `${text}\n` : '' }
    },
  },
  {
    name: 'tree',
    group: 'file',
    summary: 'list as a tree',
    usage: 'tree [-aACdDfFgilnNpqst] [-L n] [-P pat] [path]',
    manual: [
      'List directories as a tree. The default depth is 3. The default drawing is ASCII.',
      'Every name is a link: clicking it opens the file or lists the directory.',
      '-a  include names that start with a dot. .gitkeep stays hidden.',
      '-A  draw with ANSI line characters instead of ASCII.',
      '-C  colour directories and executable files, and put a format glyph before each name. On by default.',
      '-n  print plain names: no colour, no glyph.',
      '-d  list directories only.',
      '-D  print the modification time.',
      '-f  print the path from the argument, not only the name.',
      '-F  append / to directories and * to executable files.',
      '-g  print the group name stored on the file.',
      '-i  print names without the tree branches.',
      '-L n  limit the depth. -L 1 lists one level below the start.',
      '-l  accepted. This filesystem has no symbolic links, so nothing is followed.',
      '-N  print control characters as they are. The default writes them as octal escapes.',
      '-p  print the permission bits.',
      '-P pat  only names matching pat. * ? and [] work. Quote the pattern.',
      '-q  print control characters as ?.',
      '-s  print the size in bytes.',
      '-t  sort by modification time, newest first.',
    ].join('\n'),
    run(ctx, args) {
      const { opts, path } = parseTree(args)
      const lines = renderTree(ctx, opts, path)
      const limited = lines.slice(0, 400)
      const suffix = lines.length > 400 ? '\n...(truncated)\n' : '\n'
      return { code: 0, stdout: `${limited.join('\n')}${suffix}` }
    },
  },
  {
    name: 'find',
    group: 'file',
    summary: 'find by name',
    usage: 'find [path] [-name pattern] [-type f|d]',
    manual: 'The pattern matches the file name only. Quote globs, for example -name \'*.md\'.',
    run(ctx, args) {
      let start = '.'
      const expr = [...args]
      if (expr[0] && !expr[0].startsWith('-')) start = expr.shift() || '.'
      let name: string | null = null
      let type: 'f' | 'd' | null = null
      for (let i = 0; i < expr.length; i++) {
        const token = expr[i]
        if (token === '-name') name = expr[++i] ?? ''
        else if (token === '-type') {
          const value = expr[++i]
          if (value !== 'f' && value !== 'd') throw new FsError('EINVAL', 'invalid type')
          type = value
        } else throw new FsError('EINVAL', `unknown predicate ${token ?? ''}`)
      }
      const found: string[] = []
      walk(ctx, start, (item) => {
        if (found.length >= 1000) return
        const base = item === '.' ? '.' : item.slice(item.lastIndexOf('/') + 1)
        if (name && !matchGlob(name, base === '.' ? item : base)) return
        const stat = ctx.rt.fs.stat(ctx.user, resolvePath(ctx, item))
        if (type === 'f' && stat.type !== 'file') return
        if (type === 'd' && stat.type !== 'dir') return
        found.push(item)
      })
      const suffix = found.length >= 1000 ? '\n...(truncated)\n' : found.length ? '\n' : ''
      return { code: 0, stdout: `${found.join('\n')}${suffix}` }
    },
  },
  {
    name: 'stat',
    group: 'file',
    summary: 'file status',
    usage: 'stat path...',
    manual:
      'Root ignores the mode bits. Anyone else needs the owner, group, or other bits, and search permission on each parent. A guest can still write only in their own home and /tmp/<name>.',
    run(ctx, args) {
      if (!args.length) throw new FsError('EINVAL', 'missing operand')
      const blocks = args.map((arg) => {
        const stat = ctx.rt.fs.stat(ctx.user, resolvePath(ctx, arg))
        return [
          `  File: ${stat.path}`,
          `  Size: ${stat.size}`,
          `  Type: ${stat.type === 'dir' ? 'directory' : stat.encoding === 'binary' ? 'binary' : 'regular file'}`,
          `  Mode: ${formatMode(stat.type, stat.mode)} (${(stat.mode & 0o7777).toString(8).padStart(4, '0')})`,
          `   Uid: ${stat.uid}`,
          `   Gid: ${stat.gid}`,
          `Modify: ${formatTime(stat.mtime)}`,
        ].join('\n')
      })
      return { code: 0, stdout: `${blocks.join('\n\n')}\n` }
    },
  },
  {
    name: 'cat',
    group: 'file',
    summary: 'print files',
    usage: 'cat [-n] [file...]',
    manual: 'With no files, read stdin. Binary files should be downloaded with wget.',
    readsStdin: (args) => flags(args, 'n').rest.length === 0,
    run(ctx, args, stdin) {
      const { set, rest } = flags(args, 'n')
      if (!rest.length) return { code: 0, stdout: stdin }
      let stdout = ''
      let stderr = ''
      let code = 0
      for (const file of rest) {
        try {
          const node = ctx.rt.fs.read(ctx.user, resolvePath(ctx, file))
          if (node.encoding !== 'utf8') {
            stderr += `cat: ${file}: binary file, use wget\n`
            code = 1
            continue
          }
          const content = stripLinks(node.content)
          stdout += set.has('n') ? numbered(content) : content
        } catch (err) {
          stderr += `cat: ${file}: ${errorMessage(err)}\n`
          code = 1
        }
      }
      const prose = rest.every((file) => PROSE_FILE.test(file)) && stdout.length > 0
      return { code, stdout, stderr, ...(prose ? { prose: true } : {}) }
    },
  },
  {
    name: 'touch',
    group: 'file',
    summary: 'create or touch a file',
    usage: 'touch file...',
    manual: 'Create an empty file, or update the time if it exists.',
    run(ctx, args) {
      if (!args.length) throw new FsError('EINVAL', 'missing operand')
      for (const file of args) ctx.rt.fs.touch(ctx.user, resolvePath(ctx, file))
      return { code: 0 }
    },
  },
  {
    name: 'mkdir',
    group: 'file',
    summary: 'make directories',
    usage: 'mkdir [-p] dir...',
    manual: '-p creates missing parents and succeeds if the directory exists.',
    run(ctx, args) {
      const { set, rest } = flags(args, 'p')
      if (!rest.length) throw new FsError('EINVAL', 'missing operand')
      for (const dir of rest) ctx.rt.fs.mkdir(ctx.user, resolvePath(ctx, dir), { parents: set.has('p') })
      return { code: 0 }
    },
  },
  {
    name: 'rmdir',
    group: 'file',
    summary: 'remove empty directories',
    usage: 'rmdir dir...',
    manual: 'Fails when the directory is not empty.',
    run(ctx, args) {
      if (!args.length) throw new FsError('EINVAL', 'missing operand')
      for (const dir of args) ctx.rt.fs.remove(ctx.user, resolvePath(ctx, dir), { dirOnly: true })
      return { code: 0 }
    },
  },
  {
    name: 'rm',
    group: 'file',
    summary: 'remove files',
    usage: 'rm [-rf] file...',
    manual: 'Guests can remove only files they created. -r is recursive. -f ignores missing files.',
    run(ctx, args) {
      const { set, rest } = flags(args, 'rf')
      if (!rest.length) {
        if (set.has('f')) return { code: 0 }
        throw new FsError('EINVAL', 'missing operand')
      }
      for (const file of rest) {
        ctx.rt.fs.remove(ctx.user, resolvePath(ctx, file), { recursive: set.has('r'), force: set.has('f') })
      }
      return { code: 0 }
    },
  },
  {
    name: 'cp',
    group: 'file',
    summary: 'copy files',
    usage: 'cp [-r] source... dest',
    manual:
      'Copying a directory requires -r. A guest can copy a binary file only into their own home or /tmp/<name>. Root cannot publish a binary file.',
    run(ctx, args) {
      const { set, rest } = flags(args, 'rR')
      if (rest.length < 2) throw new FsError('EINVAL', 'missing operand')
      const destArg = rest[rest.length - 1] ?? ''
      const dest = resolvePath(ctx, destArg)
      const sources = rest.slice(0, -1)
      const destIsDir = existsDir(ctx, dest)
      if (sources.length > 1 && !destIsDir) throw new FsError('EINVAL', 'target is not a directory')
      for (const source of sources) {
        const from = resolvePath(ctx, source)
        const to = destIsDir ? joinPath(dest, basename(from)) : dest
        copyPath(ctx, from, to, set.has('r') || set.has('R'))
      }
      return { code: 0 }
    },
  },
  {
    name: 'scp',
    group: 'file',
    summary: 'upload local files',
    usage: 'scp [directory]',
    manual: [
      'Copy files from your computer into the site filesystem. With no argument the files go to the current directory. A file chooser opens in the browser; a path typed at the prompt is not read from your disk.',
      `Text files up to ${Math.round(MAX_FILE_BYTES / 1024)} KB become ordinary files that cat, cp, mv, md, and mail add can use. Larger or binary files up to ${Math.round(MAX_UPLOAD_BYTES / (1024 * 1024))} MB stay in this browser, cat refuses them, and wget downloads them. A guest may upload only into their own home or /tmp/<name>.`,
    ].join('\n\n'),
    async run(ctx, args) {
      if (args.length > 1) throw new FsError('EINVAL', 'usage: scp [directory]')
      const destArg = args[0] ?? '.'
      if (destArg.startsWith('-')) throw new FsError('EINVAL', `invalid option -- ${destArg}`)
      const dest = resolvePath(ctx, destArg)
      const destStat = ctx.rt.fs.stat(ctx.user, dest)
      if (destStat.type !== 'dir') throw new FsError('ENOTDIR', `${destArg}: Not a directory`)
      if (!ctx.rt.fs.allows(ctx.user, dest, 2) || !ctx.rt.fs.allows(ctx.user, dest, 1)) {
        throw new FsError('EACCES', `${destArg}: Permission denied`)
      }
      const picked = await ctx.host.pickFiles({ multiple: true })
      if (picked === null) return { code: 130, stderr: 'scp: cancelled\n' }
      if (!picked.length) return { code: 1, stderr: 'scp: no files selected\n' }
      const plans = picked.map((file) => planUpload(dest, file))
      const lines: string[] = []
      for (const plan of plans) {
        const data = await plan.file.read()
        const size = data.byteLength
        if (size > MAX_UPLOAD_BYTES) {
          throw new FsError('EINVAL', `${basename(plan.path)}: file is larger than ${Math.round(MAX_UPLOAD_BYTES / (1024 * 1024))} MB`)
        }
        const text = size <= MAX_FILE_BYTES ? decodeText(data) : null
        if (text !== null) {
          ctx.rt.fs.write(ctx.user, plan.path, text)
          lines.push(`uploaded ${plan.path} (${formatBytes(size)}, text)\n`)
        } else {
          ctx.rt.fs.writeBinary(ctx.user, plan.path, binaryUrl(plan.file.type, data), size)
          lines.push(`uploaded ${plan.path} (${formatBytes(size)}, binary; wget downloads it)\n`)
        }
      }
      return { code: 0, stdout: lines.join('') }
    },
  },
  {
    name: 'mv',
    group: 'file',
    summary: 'move or rename',
    usage: 'mv source... dest',
    manual: 'If the destination is a directory, the source is moved into it. Binary files follow the same rule as cp.',
    run(ctx, args) {
      if (args.length < 2) throw new FsError('EINVAL', 'missing operand')
      const destArg = args[args.length - 1] ?? ''
      const dest = resolvePath(ctx, destArg)
      const sources = args.slice(0, -1)
      const destIsDir = existsDir(ctx, dest)
      if (sources.length > 1 && !destIsDir) throw new FsError('EINVAL', 'target is not a directory')
      for (const source of sources) {
        const from = resolvePath(ctx, source)
        const to = destIsDir ? joinPath(dest, basename(from)) : dest
        copyPath(ctx, from, to, true)
        ctx.rt.fs.remove(ctx.user, from, { recursive: true })
      }
      return { code: 0 }
    },
  },
  {
    name: 'tee',
    group: 'file',
    summary: 'copy stdin to a file and stdout',
    usage: 'tee [-a] file...',
    manual: 'Read stdin. -a appends.',
    readsStdin: () => true,
    run(ctx, args, stdin) {
      const { set, rest } = flags(args, 'a')
      for (const file of rest) writeFile(ctx.rt.fs, ctx.user, resolvePath(ctx, file), stdin, set.has('a'))
      return { code: 0, stdout: stdin }
    },
  },
  {
    name: 'chmod',
    group: 'file',
    summary: 'change mode bits',
    usage: 'chmod mode path...',
    manual:
      'mode is octal, such as 644 or 0755, or symbolic, such as u+x or go-w. An omitted who means everyone. The owner and root may change the mode. Root is not limited by the bits when reading or writing. A guest can still write only in their own home and /tmp/<name>.',
    run(ctx, args) {
      if (args.length < 2) throw new FsError('EINVAL', 'missing operand')
      const spec = args[0] ?? ''
      for (const file of args.slice(1)) {
        const path = resolvePath(ctx, file)
        const stat = ctx.rt.fs.stat(ctx.user, path)
        ctx.rt.fs.chmod(ctx.user, path, parseMode(stat.mode, spec))
      }
      return { code: 0 }
    },
  },
  {
    name: 'chown',
    group: 'file',
    summary: 'change owner and group',
    usage: 'chown user[:group] path...',
    manual:
      'Root only. The user must exist in /etc/passwd and the group in /etc/group, the same names ls -l and tree -g print.',
    run(ctx, args) {
      if (args.length < 2) throw new FsError('EINVAL', 'missing operand')
      const spec = args[0] ?? ''
      const owner = parseOwner(spec)
      if (owner.user && !lookupUser(ctx.rt.fs, owner.user)) {
        throw new FsError('EINVAL', `invalid user: '${owner.user}'`)
      }
      if (owner.group !== null) {
        const groups = parseGroup(readGroupFile(ctx))
        if (!groups.some((group) => group.name === owner.group)) {
          throw new FsError('EINVAL', `invalid group: '${owner.group}'`)
        }
      }
      for (const file of args.slice(1)) {
        ctx.rt.fs.chown(ctx.user, resolvePath(ctx, file), owner.user, owner.group)
      }
      return { code: 0 }
    },
  },
]

function longEntry(ctx: ShellCtx, path: string, name: string, icons = true): string {
  const stat = ctx.rt.fs.stat(ctx.user, path)
  const mode = formatMode(stat.type, stat.mode)
  const size = String(stat.size).padStart(6, ' ')
  return `${mode} 1 ${stat.uid} ${stat.gid} ${size} ${formatTime(stat.mtime)} ${paint(ctx, path, name, icons)}`
}

function paint(ctx: ShellCtx, path: string, name: string, icons = true): string {
  let text = name
  try {
    const stat = ctx.rt.fs.stat(ctx.user, path)
    if (stat.type === 'dir') text = `${BLUE}${name}${RESET}`
    // The glyph sits outside the colour escape: an emoji brings its own colour.
    if (icons) text = `${iconFor(name, stat)} ${text}`
  } catch {
    return name
  }
  return linkPath(ctx, path, text)
}

function columnize(names: string[], width: number): string {
  if (!names.length) return ''
  const widest = Math.max(...names.map((name) => displayWidth(name)))
  const colWidth = widest + 2
  const cols = Math.max(1, Math.floor(width / colWidth))
  if (cols <= 1) return names.join('\n')
  const rows = Math.ceil(names.length / cols)
  const lines: string[] = []
  for (let row = 0; row < rows; row++) {
    let line = ''
    for (let col = 0; col < cols; col++) {
      const name = names[row + col * rows]
      if (name === undefined) continue
      line += col === cols - 1 ? name : padEndDisplay(name, colWidth)
    }
    lines.push(line.trimEnd())
  }
  return lines.join('\n')
}

interface TreeOpts {
  all: boolean
  ansi: boolean
  color: boolean
  dirs: boolean
  times: boolean
  full: boolean
  classify: boolean
  group: boolean
  flat: boolean
  depth: number
  names: 'octal' | 'question' | 'raw'
  perms: boolean
  pattern: string | null
  size: boolean
  byTime: boolean
}

function treeDefaults(): TreeOpts {
  return {
    all: false,
    ansi: false,
    color: true,
    dirs: false,
    times: false,
    full: false,
    classify: false,
    group: false,
    flat: false,
    depth: 3,
    names: 'octal',
    perms: false,
    pattern: null,
    size: false,
    byTime: false,
  }
}

function parseTree(args: string[]): { opts: TreeOpts; path: string } {
  const opts = treeDefaults()
  const rest: string[] = []
  for (let i = 0; i < args.length; i++) {
    const arg = args[i] ?? ''
    if (arg === '--') {
      rest.push(...args.slice(i + 1))
      break
    }
    if (!arg.startsWith('-') || arg === '-') {
      rest.push(arg)
      continue
    }
    const body = arg.slice(1)
    for (let c = 0; c < body.length; c++) {
      const ch = body[c] ?? ''
      if (ch === 'L' || ch === 'P') {
        const inline = body.slice(c + 1)
        const value = inline || args[++i]
        if (ch === 'L') opts.depth = numberArg(value, 'level')
        else {
          if (!value) throw new FsError('EINVAL', 'missing pattern')
          opts.pattern = value
        }
        break
      }
      if (ch === 'a') opts.all = true
      else if (ch === 'A') opts.ansi = true
      else if (ch === 'C') opts.color = true
      else if (ch === 'd') opts.dirs = true
      else if (ch === 'D') opts.times = true
      else if (ch === 'f') opts.full = true
      else if (ch === 'F') opts.classify = true
      else if (ch === 'g') opts.group = true
      else if (ch === 'i') opts.flat = true
      else if (ch === 'l') continue
      else if (ch === 'n') opts.color = false
      else if (ch === 'N') opts.names = 'raw'
      else if (ch === 'p') opts.perms = true
      else if (ch === 'q') opts.names = 'question'
      else if (ch === 's') opts.size = true
      else if (ch === 't') opts.byTime = true
      else throw new FsError('EINVAL', `invalid option -- ${ch}`)
    }
  }
  if (rest.length > 1) throw new FsError('EINVAL', 'too many arguments')
  return { opts, path: rest[0] || '.' }
}

function renderTree(ctx: ShellCtx, opts: TreeOpts, rootArg: string): string[] {
  const lines: string[] = []
  const abs = resolvePath(ctx, rootArg)
  const stat = ctx.rt.fs.stat(ctx.user, abs)
  lines.push(treeLabel(opts, abs, stat, rootArg))
  if (stat.type === 'dir') fillTree(ctx, opts, abs, rootArg, '', opts.depth, lines)
  return lines
}

function fillTree(
  ctx: ShellCtx,
  opts: TreeOpts,
  abs: string,
  display: string,
  prefix: string,
  depth: number,
  lines: string[],
) {
  if (depth < 1 || lines.length > 400) return
  let names: string[]
  try {
    names = ctx.rt.fs.readdir(ctx.user, abs)
  } catch (err) {
    if (err instanceof FsError && err.code === 'EACCES') {
      lines.push(`${prefix}[Permission denied]`)
      return
    }
    throw err
  }
  names = names.filter((name) => opts.all || !name.startsWith('.'))
  names = names.filter((name) => keepTree(ctx, opts, abs, name, depth))
  names = orderTree(ctx, opts, abs, names)
  const graphics = opts.flat ? FLAT : opts.ansi ? ANSI : ASCII
  names.forEach((name, index) => {
    if (lines.length > 400) return
    const last = index === names.length - 1
    const childAbs = joinPath(abs, name)
    const childDisplay = opts.full ? joinPath(display, name) : name
    let stat: Stat
    try {
      stat = ctx.rt.fs.stat(ctx.user, childAbs)
    } catch {
      lines.push(`${prefix}${graphics.branch(last)}${renderControls(childDisplay, opts.names)}`)
      return
    }
    lines.push(`${prefix}${graphics.branch(last)}${treeLabel(opts, childAbs, stat, childDisplay)}`)
    if (stat.type === 'dir') {
      fillTree(ctx, opts, childAbs, childDisplay, `${prefix}${graphics.pad(last)}`, depth - 1, lines)
    }
  })
}

function keepTree(ctx: ShellCtx, opts: TreeOpts, dir: string, name: string, depth: number): boolean {
  const abs = joinPath(dir, name)
  let stat: Stat
  try {
    stat = ctx.rt.fs.stat(ctx.user, abs)
  } catch {
    return true
  }
  if (opts.dirs && stat.type !== 'dir') return false
  if (!opts.pattern) return true
  if (matchGlob(opts.pattern, name)) return true
  if (stat.type !== 'dir') return false
  return containsMatch(ctx, opts, abs, depth - 1)
}

function containsMatch(ctx: ShellCtx, opts: TreeOpts, abs: string, depth: number): boolean {
  if (depth < 1 || !opts.pattern) return false
  let names: string[]
  try {
    names = ctx.rt.fs.readdir(ctx.user, abs)
  } catch {
    return false
  }
  for (const name of names) {
    if (!opts.all && name.startsWith('.')) continue
    if (matchGlob(opts.pattern, name)) return true
    if (depth <= 1) continue
    try {
      if (ctx.rt.fs.stat(ctx.user, joinPath(abs, name)).type !== 'dir') continue
    } catch {
      continue
    }
    if (containsMatch(ctx, opts, joinPath(abs, name), depth - 1)) return true
  }
  return false
}

function orderTree(ctx: ShellCtx, opts: TreeOpts, dir: string, names: string[]): string[] {
  if (!opts.byTime) return names
  const stamp = (name: string) => {
    try {
      return ctx.rt.fs.stat(ctx.user, joinPath(dir, name)).mtime
    } catch {
      return 0
    }
  }
  return [...names].sort((a, b) => stamp(b) - stamp(a) || a.localeCompare(b, 'zh-CN'))
}

/**
 * One tree line. The name is always a link, so a click opens it: `ls` for a
 * directory, `md`/`pdf`/`cat`/`wget` for a file. The link is an OSC 8 target,
 * so a pipe, a redirect and the real terminal see the plain name.
 */
function treeLabel(opts: TreeOpts, abs: string, stat: Stat, display: string): string {
  const parts: string[] = []
  if (opts.perms) parts.push(`[${formatMode(stat.type, stat.mode)}]`)
  if (opts.size) parts.push(`[${stat.size}]`)
  if (opts.group) parts.push(`[${stat.gid}]`)
  if (opts.times) parts.push(`[${formatTime(stat.mtime)}]`)
  let name = renderControls(display, opts.names)
  if (opts.classify) name += stat.type === 'dir' ? '/' : executable(stat.mode) ? '*' : ''
  if (opts.color) {
    const color = stat.type === 'dir' ? BLUE : executable(stat.mode) ? BOLD : ''
    if (color) name = `${color}${name}${RESET}`
    // The glyph sits outside the colour escape, as in ls, so it keeps its own ink.
    name = `${iconFor(display, stat)} ${name}`
  }
  const command = openCommand(abs, stat.type === 'dir' ? 'dir' : 'file', stat.encoding === 'binary')
  if (command) name = link(name, command)
  parts.push(name)
  return parts.join(' ')
}

function executable(mode: number): boolean {
  return (mode & 0o111) !== 0
}

function renderControls(text: string, style: TreeOpts['names']): string {
  if (style === 'raw') return text
  let out = ''
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0
    if (code >= 32 && code !== 127) out += ch
    else if (style === 'question') out += '?'
    else out += `\\${code.toString(8).padStart(3, '0')}`
  }
  return out
}

const ASCII = {
  branch: (last: boolean) => (last ? '`-- ' : '|-- '),
  pad: (last: boolean) => (last ? '    ' : '|   '),
}
const ANSI = {
  branch: (last: boolean) => (last ? 'â””â”€â”€ ' : 'â”œâ”€â”€ '),
  pad: (last: boolean) => (last ? '    ' : 'â”‚   '),
}
const FLAT = {
  branch: (_last: boolean) => '',
  pad: (_last: boolean) => '',
}

function walk(ctx: ShellCtx, path: string, visit: (path: string) => void) {
  visit(path)
  let stat: Stat
  try {
    stat = ctx.rt.fs.stat(ctx.user, resolvePath(ctx, path))
  } catch (err) {
    if (err instanceof FsError && (err.code === 'EACCES' || err.code === 'ENOENT')) return
    throw err
  }
  if (stat.type !== 'dir') return
  let names: string[]
  try {
    names = ctx.rt.fs.readdir(ctx.user, stat.path)
  } catch (err) {
    if (err instanceof FsError && err.code === 'EACCES') return
    throw err
  }
  for (const name of names) walk(ctx, joinPath(path, name), visit)
}

function copyPath(ctx: ShellCtx, from: string, to: string, recursive: boolean) {
  if (from === to) return
  if (isInside(from, to)) throw new FsError('EINVAL', 'cannot copy a directory into itself')
  const stat = ctx.rt.fs.stat(ctx.user, from)
  if (stat.type === 'dir') {
    if (!recursive) throw new FsError('EISDIR', `${from}: Is a directory`)
    try {
      ctx.rt.fs.mkdir(ctx.user, to)
    } catch (err) {
      if (!(err instanceof FsError) || err.code !== 'EEXIST') throw err
      if (ctx.rt.fs.stat(ctx.user, to).type !== 'dir') throw err
    }
    for (const name of ctx.rt.fs.readdir(ctx.user, from)) copyPath(ctx, joinPath(from, name), joinPath(to, name), true)
    return
  }
  ctx.rt.fs.cloneFile(ctx.user, from, to)
}

interface UploadPlan {
  file: PickedFile
  path: string
}

function planUpload(dir: string, file: PickedFile): UploadPlan {
  const name = uploadName(file.name)
  if (file.size > MAX_UPLOAD_BYTES) {
    throw new FsError('EINVAL', `${name}: file is larger than ${Math.round(MAX_UPLOAD_BYTES / (1024 * 1024))} MB`)
  }
  return { file, path: joinPath(dir, name) }
}

function decodeText(data: ArrayBuffer): string | null {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(data).replace(/\r\n/g, '\n')
  } catch {
    return null
  }
}

function uploadName(raw: string): string {
  const name = raw.replace(/^.*[\\/]/, '').trim()
  if (!name || name === '.' || name === '..' || name.length > 200 || /[\u0000-\u001f\u007f]/.test(name)) {
    throw new FsError('EINVAL', `${raw || '(unnamed)'}: invalid file name`)
  }
  return name
}

function binaryUrl(mime: string, data: ArrayBuffer): string {
  const bytes = new Uint8Array(data)
  let binary = ''
  const chunk = 0x8000
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk))
  }
  const type = /^[\w.+-]+\/[\w.+-]+$/.test(mime) ? mime : 'application/octet-stream'
  return `data:${type};base64,${btoa(binary)}`
}

function formatBytes(size: number): string {
  if (size < 1024) return `${size} B`
  if (size < 1024 * 1024) return `${Math.round(size / 1024)} KB`
  return `${(size / (1024 * 1024)).toFixed(1)} MB`
}

function existsDir(ctx: ShellCtx, path: string): boolean {
  try {
    return ctx.rt.fs.stat(ctx.user, path).type === 'dir'
  } catch (err) {
    if (err instanceof FsError && err.code === 'ENOENT') return false
    throw err
  }
}

function numbered(text: string): string {
  const lines = splitLines(text)
  const body = lines.map((line, index) => `${String(index + 1).padStart(6)}\t${line}`).join('\n')
  if (!body) return text
  return text.endsWith('\n') || text === '' ? `${body}\n` : body
}

function parseMode(current: number, spec: string): number {
  try {
    return applyMode(current, spec)
  } catch {
    throw new FsError('EINVAL', `invalid mode ${spec}`)
  }
}

function readGroupFile(ctx: ShellCtx): string {
  try {
    const node = ctx.rt.fs.read(ctx.user, '/etc/group')
    return node.encoding === 'utf8' ? node.content : ''
  } catch {
    return ''
  }
}

function parseOwner(spec: string): { user: string; group: string | null } {
  const colon = spec.indexOf(':')
  const user = colon < 0 ? spec : spec.slice(0, colon)
  const group = colon < 0 ? null : spec.slice(colon + 1)
  const legal = /^[^\s/\\:\u0000]{1,32}$/
  if ((!user && group === null) || (user && !legal.test(user)) || (group !== null && !legal.test(group))) {
    throw new FsError('EINVAL', 'invalid owner')
  }
  return { user, group }
}

function numberArg(value: string | undefined, label: string): number {
  const number = Number(value)
  if (!value || !Number.isFinite(number) || number < 0) throw new FsError('EINVAL', `invalid ${label}`)
  return number
}

function formatTime(ms: number): string {
  if (!ms) return '------------'
  const date = new Date(ms)
  const p = (value: number) => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())} ${p(date.getHours())}:${p(date.getMinutes())}`
}
