import { basename } from '../../kernel/path'
import { padEndDisplay, displayWidth } from '../../kernel/text'
import { stripLinks } from '../../kernel/text'
import { FsError } from '../../kernel/vfs'
import { localeName, otherLocale, setLocale, strings, type Locale } from '../../config/i18n'
import type { PaneDir } from '../../mux/mux'
import { frontPage, openSection, readSections, workPage } from '../../site/pages'
import { checkToken, isDarkGround, parseTheme, resolve, type Theme } from '../../style/theme'
import type { ShellCtx } from '../context'
import type { CommandResult } from '../context'
import type { CommandSpec } from './types'
import { mailCommand } from './mail'
import { errorMessage, link, linkPath, resolvePath } from './helpers'

export const siteCommands: CommandSpec[] = [
  {
    name: 'index',
    group: 'site',
    summary: 'the map of the sections',
    usage: 'index',
    manual:
      'Print a compact map: the section labels, the directory behind each one, and the reader\'s own home. A label opens the section; a path lists the directory. The front page itself is `home`.',
    run(ctx) {
      const t = strings(ctx.rt.locale)
      const home = ctx.user.home
      const owner = `/home/${ctx.rt.site.owner}`
      const sections = readSections(ctx.rt, ctx.user)
      const rows: { label: string; command: string | null; path: string; note: string }[] = []

      rows.push({
        label: t.indexThisDir,
        command: null,
        path: home,
        note: home === owner ? t.indexPublished : t.indexHomeNote,
      })
      if (home !== owner && kind(ctx, owner) === 'dir') {
        rows.push({ label: t.indexOwner, command: 'open about', path: owner, note: t.indexOwnerNote })
      }
      for (const section of sections) {
        rows.push({
          label: `${section.number} ${section.label}`,
          command: `open ${section.id}`,
          path: section.path,
          note: section.note,
        })
      }

      const pathW = Math.max(...rows.map((row) => displayWidth(row.path)))
      let labelW = Math.min(26, Math.max(16, ...rows.map((row) => displayWidth(row.label))))
      let noteW = Math.min(30, Math.max(0, ...rows.map((row) => displayWidth(row.note))))
      const budget = Math.max(40, ctx.columns || 80)
      while (labelW + noteW + pathW + 6 > budget && noteW > 0) noteW -= 1
      while (labelW + noteW + pathW + 6 > budget && labelW > 12) labelW -= 1

      const line = (row: { label: string; command: string | null; path: string; note: string }) => {
        const gap = (width: number, value: string) => ' '.repeat(Math.max(0, width - displayWidth(value)))
        const label = row.command ? link(row.label, row.command) : row.label
        const head = `${label}${gap(labelW, row.label)}  ${noteW ? `${fit(row.note, noteW)}  ` : ''}`
        return `${head}${linkPath(ctx, row.path, row.path)}`
      }

      const out: string[] = [`${ctx.user.name}@${ctx.env.HOSTNAME ?? 'home'}: index`, '']
      for (const row of rows) out.push(line(row))
      out.push('')
      out.push(t.indexHint.replace(/\bhome\b/g, link('home', 'home')))
      return { code: 0, stdout: `${out.join('\n')}\n` }
    },
  },
  {
    name: 'home',
    group: 'site',
    summary: 'the front page',
    usage: 'home',
    manual:
      'Open the front page: the statement, the portrait, then the numbered index of sections. The same page greets a visitor on arrival, so nothing has to be typed to start reading; `hello` prints it again after the greeting.',
    run(ctx) {
      const page = frontPage(ctx.rt, ctx.user)
      return {
        code: 0,
        stage: { kind: 'page', title: strings(ctx.rt.locale).home, page },
      }
    },
  },
  {
    name: 'lang',
    group: 'site',
    summary: 'switch the page language: English or 中文',
    usage: 'lang [en|zh|toggle]',
    manual:
      'Without an argument, toggle between English and 中文. `lang en` and `lang zh` choose one. The page remembers the choice in this browser, and the front page, the masthead and the section labels follow it.\n\nA text file may carry a `.zh` neighbour: /etc/landing.zh, /etc/sections.zh and /etc/motd.zh are read instead when the language is 中文, and the English file is the fallback. Adding a translation is a file, not a code change.',
    run(ctx, args) {
      if (args.length > 1) throw new FsError('EINVAL', 'too many arguments')
      const raw = (args[0] ?? '').toLowerCase()
      let next: Locale
      if (!raw || raw === 'toggle') next = otherLocale(ctx.rt.locale)
      else if (raw === 'en' || raw === 'english') next = 'en'
      else if (raw === 'zh' || raw === 'cn' || raw === 'chinese' || raw === '中文') next = 'zh'
      else return { code: 1, stderr: `lang: ${args[0]}: use en or zh\n` }
      setLocale(ctx.rt, next)
      return { code: 0, stdout: `${strings(next).languageSet(localeName(next))}\n` }
    },
  },
  {
    name: 'open',
    group: 'site',
    summary: 'open a column',
    usage: 'open <name>',
    manual:
      'Open one section from /etc/sections: work, notes, log, about, or any column the owner adds. With no name, print the front page. Adding a column is a line in that file and a directory; no command has to change.',
    run(ctx, args) {
      if (args.length > 1) throw new FsError('EINVAL', 'too many arguments')
      const id = args[0] ?? ''
      const page = id ? openSection(ctx.rt, ctx.user, id) : frontPage(ctx.rt, ctx.user)
      return { code: 0, stage: { kind: 'page', title: page.title, page } }
    },
  },
  {
    name: 'work',
    group: 'site',
    summary: 'the work index, or one work',
    usage: 'work [name|path]',
    manual:
      'Without an argument, open the work index: honors, current work, archive, research. With a name or a path, open that work as a page built from its about.log.',
    run(ctx, args) {
      if (args.length > 1) throw new FsError('EINVAL', 'too many arguments')
      const page = args[0] ? workPage(ctx.rt, ctx.user, args[0]) : openSection(ctx.rt, ctx.user, 'work')
      return { code: 0, stage: { kind: 'page', title: page.title, page } }
    },
  },
  {
    name: 'notes',
    group: 'site',
    summary: 'the reading notes',
    usage: 'notes',
    manual: 'Open the notes index: one column per shelf, every note one click from the front page.',
    run(ctx) {
      const page = openSection(ctx.rt, ctx.user, 'notes')
      return { code: 0, stage: { kind: 'page', title: page.title, page } }
    },
  },
  {
    name: 'log',
    group: 'site',
    summary: 'the development log',
    usage: 'log',
    manual: 'Open the log section: how this machine was built, in Chinese and English.',
    run(ctx) {
      const page = openSection(ctx.rt, ctx.user, 'log')
      return { code: 0, stage: { kind: 'page', title: page.title, page } }
    },
  },
  {
    name: 'about',
    group: 'site',
    summary: 'the statement and CV',
    usage: 'about',
    manual: 'Open the about page: the longer statement, the CV, contact and the machine\'s own guide.',
    run(ctx) {
      const page = openSection(ctx.rt, ctx.user, 'about')
      return { code: 0, stage: { kind: 'page', title: page.title, page } }
    },
  },
  {
    name: 'less',
    group: 'site',
    summary: 'page through text',
    usage: 'less [file...]',
    manual: 'Space pages down, b pages up, j/k or arrows move, g/G jump, q quits. Also works at the end of a pipe.',
    readsStdin: (args) => args.filter((arg) => !arg.startsWith('-')).length === 0,
    run(ctx, args, stdin) {
      const files = args.filter((arg) => !arg.startsWith('-'))
      if (args.some((arg) => arg.startsWith('-') && arg !== '-')) throw new FsError('EINVAL', 'unsupported option')
      let text = stdin
      if (files.length) {
        text = files
          .map((file) => {
            const node = ctx.rt.fs.read(ctx.user, resolvePath(ctx, file))
            if (node.encoding !== 'utf8') throw new FsError('EINVAL', `${file}: binary file, use wget`)
            const content = stripLinks(node.content)
            return files.length > 1 ? `==> ${file} <==\n${content}` : content
          })
          .join('\n')
      }
      if (text && !text.endsWith('\n')) text += '\n'
      return { code: 0, pager: text }
    },
  },
  {
    name: 'wget',
    group: 'site',
    summary: 'download a site file',
    usage: 'wget [-O name] path...',
    manual: 'Download a file from this site to your computer. External URLs are disabled. Use this for PDF and other binary files.',
    run(ctx, args) {
      let output = ''
      const files: string[] = []
      for (let i = 0; i < args.length; i++) {
        const arg = args[i] ?? ''
        if (arg === '-O') output = args[++i] ?? ''
        else if (arg.startsWith('-')) throw new FsError('EINVAL', `invalid option -- ${arg}`)
        else files.push(arg)
      }
      if (!files.length) throw new FsError('EINVAL', 'missing url')
      if (output && files.length !== 1) throw new FsError('EINVAL', '-O requires one file')
      const downloads = []
      let stderr = ''
      for (const file of files) {
        if (/^[a-z]+:\/\//i.test(file)) {
          stderr += `wget: external urls are disabled: ${file}\n`
          continue
        }
        const path = resolvePath(ctx, file)
        const node = ctx.rt.fs.read(ctx.user, path)
        const filename = output || basename(path)
        if (node.encoding === 'binary') {
          if (!node.url) {
            stderr += `wget: ${file}: no data\n`
            continue
          }
          downloads.push({ filename, href: node.url, mime: mimeOf(filename) })
        } else {
          downloads.push({ filename, text: node.content, mime: mimeOf(filename) })
        }
      }
      return { code: stderr ? 1 : 0, stderr, downloads }
    },
  },
  mailCommand,
  {
    name: 'tmux',
    group: 'site',
    summary: 'multiplex panes',
    usage: 'tmux <subcommand>',
    manual:
      'Ctrl-b is the prefix. % splits left/right, " splits up/down, arrows move, Alt+arrows resizes, x closes, c opens a window, n/p or 0-9 switch.\n\n' +
      'Subcommands: ls | list-windows | list-panes | split-window [-h] | select-pane -L|-R|-U|-D | resize-pane -L|-R|-U|-D [n] | kill-pane | new-window | next-window | prev-window | rename-window name | kill-window | new -s name | switch -t name | kill-session -t name',
    run(ctx, args) {
      const mux = ctx.rt.mux
      if (!mux) return { code: 1, stderr: 'tmux: not available\n' }
      const sub = args[0] || 'ls'
      if (sub === 'ls' || sub === 'list-sessions') return { code: 0, stdout: mux.listText() }
      if (sub === 'list-windows' || sub === 'lsw') return { code: 0, stdout: mux.windowsText() }
      if (sub === 'list-panes' || sub === 'lsp') return { code: 0, stdout: mux.panesText() }
      if (sub === 'split-window' || sub === 'splitw') {
        mux.split(args.includes('-h') ? 'h' : 'v')
        return { code: 0 }
      }
      if (sub === 'select-pane') {
        const flag = paneFlag(args)
        if (!flag) return { code: 1, stderr: 'tmux: usage: select-pane -L|-R|-U|-D\n' }
        mux.selectPane(flag)
        return { code: 0 }
      }
      if (sub === 'resize-pane' || sub === 'resizep') {
        const flag = paneFlag(args)
        if (!flag) return { code: 1, stderr: 'tmux: usage: resize-pane -L|-R|-U|-D [cells]\n' }
        const count = args.find((arg) => /^\d+$/.test(arg))
        const moved = mux.resizePane(flag, count ? Number(count) : undefined)
        return { code: moved ? 0 : 1, stderr: moved ? '' : 'tmux: no divider in that direction\n' }
      }
      if (sub === 'kill-pane') {
        const killed = mux.killPane()
        return { code: killed ? 0 : 1, stderr: killed ? '' : 'tmux: cannot kill the last pane\n' }
      }
      if (sub === 'kill-window') {
        const killed = mux.killWindow()
        return { code: killed ? 0 : 1, stderr: killed ? '' : 'tmux: cannot kill the last window\n' }
      }
      if (sub === 'rename-window' || sub === 'renamew') {
        const name = args[1] ?? ''
        if (!name) return { code: 1, stderr: 'tmux: usage: rename-window name\n' }
        return mux.renameWindow(name)
          ? { code: 0 }
          : { code: 1, stderr: 'tmux: a window name is 1 to 32 characters on one line\n' }
      }
      if (sub === 'new-window') {
        mux.newWindow()
        return { code: 0 }
      }
      if (sub === 'next-window') {
        mux.nextWindow(1)
        return { code: 0 }
      }
      if (sub === 'prev-window') {
        mux.nextWindow(-1)
        return { code: 0 }
      }
      if (sub === 'select-window') {
        const target = option(args, '-t')
        if (!/^\d+$/.test(target)) return { code: 1, stderr: 'tmux: usage: select-window -t index\n' }
        const ok = mux.selectWindow(Number(target))
        return { code: ok ? 0 : 1, stderr: ok ? '' : `tmux: no window ${target}\n` }
      }
      if (sub === 'new' || sub === 'new-session') {
        const name = option(args, '-s')
        if (!name) return { code: 1, stderr: 'tmux: usage: tmux new -s name\n' }
        if (!mux.newSession(name)) return { code: 1, stderr: 'tmux: cannot create session\n' }
        return { code: 0 }
      }
      if (sub === 'switch' || sub === 'attach') {
        const name = option(args, '-t')
        if (!name || !mux.switchSession(name)) return { code: 1, stderr: 'tmux: session not found\n' }
        return { code: 0 }
      }
      if (sub === 'kill-session') {
        const name = option(args, '-t')
        if (!name || !mux.killSession(name)) return { code: 1, stderr: 'tmux: cannot kill session\n' }
        return { code: 0 }
      }
      return {
        code: 1,
        stderr: 'tmux: ls | split-window [-h] | select-pane -L|-R|-U|-D | kill-pane | new-window | next-window | prev-window | new -s name | switch -t name | kill-session -t name\n',
      }
    },
  },
  {
    name: 'style',
    group: 'site',
    summary: 'list, change or adjust the visual style',
    usage: 'style [-l] [number|name|auto|set|get|reset|dump] [token value...]',
    manual: [
      'With no argument, switch to the next style. A number picks one by index, counting from 0: "style 0" is the light paper style, "style 1" the dark terminal style. A name works too, and "style -l" prints the numbers. "style auto" forgets the choice and follows the browser, so the page opens light or dark to match the machine it is read on.',
      'A style is a table of values, so a single element can be changed without a second stylesheet:',
      '  style get                 print the values in force',
      '  style get --bg            print one value',
      '  style set --bg=#fafafa   overlay one or more values on the current style (quote a colour, or use =)',
      '  style reset               drop the overlay and use the file again',
      '  style dump                print the current values as a .theme file, ready for "style dump > mine.theme"',
      'The token names are the ones app.css reads (--bg, --fg, --accent, --rule-w, ...); "style get" prints all of them. A value is validated here, so a typo is caught before it reaches the page. "mount style file.theme" applies a whole file the same way. Every use attaches /dev/style; "style auto" detaches it.',
    ].join('\n'),
    run(ctx, args) {
      const arg = (args[0] ?? '').trim()
      if (arg === '-l' || arg === '--list') return styleList(ctx)
      if (arg === 'set') return styleSet(ctx, args.slice(1))
      if (arg === 'get' || arg === 'show') return styleGet(ctx, args.slice(1))
      if (arg === 'reset') return styleReset(ctx)
      if (arg === 'dump') return styleDump(ctx)
      return styleApply(ctx, arg)
    },
  },
]

/** `style -l`: the names this build carries, in index order. */
export function styleList(ctx: ShellCtx): CommandResult {
  const host = ctx.host.style
  if (!host) return { code: 1, stderr: 'style: this terminal cannot restyle itself\n' }
  const names = [...host.list()]
  const now = host.current()
  const rows = names.map((name, index) => {
    const mark = name === now ? '*' : ' '
    return `  ${mark} ${index}  ${col(name, 12)}`
  })
  return { code: 0, stdout: `styles:\n${rows.join('\n')}\n` }
}

/**
 * Apply one style. An empty argument walks to the next name; `auto` forgets the
 * choice and detaches the device, which is why `umount style` is just this.
 * Both `style` and `mount style` land here, so the two cannot drift.
 */
export function styleApply(ctx: ShellCtx, arg: string): CommandResult {
  const host = ctx.host.style
  if (!host) return { code: 1, stderr: 'style: this terminal cannot restyle itself\n' }
  const names = [...host.list()]
  const nowhere = names.length ? `try 0-${names.length - 1}` : 'this build carries no style'

  const apply = (name: string): CommandResult => {
    if (!host.set(name)) return { code: 1, stderr: `style: ${name}: not found; ${nowhere}\n` }
    ctx.rt.devices.set('style', name)
    return { code: 0, stdout: `style: ${name}\n` }
  }

  if (!arg) {
    // A bare call walks the list, which is how you try a palette you cannot name.
    const from = names.indexOf(host.current())
    const next = names[(from + 1) % names.length]
    if (!next) return { code: 1, stderr: `style: ${nowhere}\n` }
    return apply(next)
  }
  if (arg === 'auto') {
    if (!host.auto) return { code: 1, stderr: 'style: this page cannot follow the browser\n' }
    const name = host.auto()
    // `auto` means "no explicit choice", so the device is no longer attached.
    ctx.rt.devices.remove('style')
    return { code: 0, stdout: `style: auto (${name})\n` }
  }
  if (/^\d+$/.test(arg)) {
    const name = names[Number(arg)]
    if (!name) {
      return { code: 1, stderr: `style: ${arg}: out of range; 0-${names.length - 1}\n` }
    }
    return apply(name)
  }
  return apply(arg)
}

/** `style set --bg #fafafa --rule #ddd`: validated one pair at a time. */
export function styleSet(ctx: ShellCtx, args: string[]): CommandResult {
  const host = ctx.host.style
  if (!host) return { code: 1, stderr: 'style: this terminal cannot restyle itself\n' }
  if (!host.apply) return { code: 1, stderr: 'style: this page cannot apply a token table\n' }
  if (!args.length) return { code: 1, stderr: 'style: usage: style set --bg #fafafa [--fg #000 ...]\n' }

  const values: Record<string, string> = {}
  for (let i = 0; i < args.length; i++) {
    const raw = args[i] ?? ''
    // `--bg=#fafafa` is one word, which is the only form that works with a
    // colour: the shell reads a word that begins with # as a comment.
    const eq = raw.indexOf('=')
    const token = eq > 0 ? raw.slice(0, eq) : raw
    if (!token.startsWith('--')) {
      return { code: 1, stderr: `style: set: ${token}: a token starts with --; try style get\n` }
    }
    const value = eq > 0 ? raw.slice(eq + 1) : args[++i]
    if (value === undefined || value === '') return { code: 1, stderr: `style: set: ${token} has no value\n` }
    const problem = checkToken(token, value, host.tokens ? Object.keys(host.tokens()) : [])
    if (problem) return { code: 1, stderr: `style: set: ${problem}\n` }
    values[token] = value
  }

  if (!host.apply(values)) return { code: 1, stderr: 'style: set: the page refused these values\n' }
  ctx.rt.devices.set('style', host.current(), { override: String(Object.keys(values).length) })
  const rows = Object.entries(values).map(([key, value]) => `${key}: ${value}`)
  return { code: 0, stdout: `style: applied ${rows.length} value${rows.length === 1 ? '' : 's'}\n${rows.join('\n')}\n` }
}

/** `style get [--token]`: the values the page is rendering with. */
export function styleGet(ctx: ShellCtx, args: string[]): CommandResult {
  const host = ctx.host.style
  if (!host?.tokens) return { code: 1, stderr: 'style: this page cannot report its values\n' }
  const all = host.tokens()
  const only = args[0]
  if (only) {
    if (!only.startsWith('--')) return { code: 1, stderr: `style: get: ${only}: a token starts with --\n` }
    const value = all[only]
    if (value === undefined) return { code: 1, stderr: `style: get: ${only}: not a token\n` }
    return { code: 0, stdout: `${value}\n` }
  }
  const names = Object.keys(all).sort()
  const rows = names.map((name) => `  ${padEndDisplay(name, 20)}${all[name]}`)
  return { code: 0, stdout: `${rows.join('\n')}\n` }
}

/** `style reset`: forget the overlay, keep the chosen style. */
export function styleReset(ctx: ShellCtx): CommandResult {
  const host = ctx.host.style
  if (!host?.reset) return { code: 1, stderr: 'style: this page cannot drop an overlay\n' }
  if (!host.reset()) return { code: 1, stderr: 'style: reset: the page refused\n' }
  const name = host.current()
  ctx.rt.devices.set('style', name)
  return { code: 0, stdout: `style: ${name}, with the file's own values\n` }
}

/**
 * `style dump`: the values in force as a `.theme` file.
 *
 * This is the round trip the split was built for: read the page, edit the file,
 * mount it again. Because the output is exactly what `parseTheme` accepts, a
 * `style dump > mine.theme` is already a valid theme.
 */
export function styleDump(ctx: ShellCtx): CommandResult {
  const host = ctx.host.style
  if (!host?.tokens) return { code: 1, stderr: 'style: this page cannot report its values\n' }
  const all = host.tokens()
  const ground = resolve(all, '--bg') ?? '#ffffff'
  const scheme = isDarkGround(ground) ? 'dark' : 'light'
  const rows = Object.entries(all).map(([key, value]) => `${key}: ${value}`)
  return {
    code: 0,
    stdout: `# ${host.current()} as this page renders it; save as name.theme and mount it back.\nscheme: ${scheme}\n\n${rows.join('\n')}\n`,
  }
}

/**
 * Apply a whole `.theme` file from the filesystem.
 *
 * The file is untrusted input, so it goes through the same parser the build
 * uses: a token outside the vocabulary, a value of the wrong kind, or anything
 * that could fetch a URL is refused with the line number. Nothing is written
 * back, so a mounted file only ever changes this pane's appearance.
 */
export function styleMountFile(ctx: ShellCtx, path: string): CommandResult {
  const host = ctx.host.style
  if (!host) return { code: 1, stderr: 'mount: style: this terminal cannot restyle itself\n' }
  if (!host.apply) return { code: 1, stderr: 'mount: style: this page cannot apply a token table\n' }
  const full = resolvePath(ctx, path)
  let text: string
  try {
    const node = ctx.rt.fs.read(ctx.user, full)
    if (node.encoding !== 'utf8') return { code: 1, stderr: `mount: style: ${path}: binary file\n` }
    text = node.content
  } catch (err) {
    return { code: 1, stderr: `mount: style: ${path}: ${errorMessage(err)}\n` }
  }
  let theme: Theme
  try {
    theme = parseTheme(basename(full).replace(/\.theme$/, ''), text)
  } catch (err) {
    return { code: 1, stderr: `mount: style: ${path}: ${errorMessage(err)}\n` }
  }
  if (!host.apply(theme.tokens)) return { code: 1, stderr: 'mount: style: the page refused this table\n' }
  const count = Object.keys(theme.tokens).length
  ctx.rt.devices.set('style', basename(full), { values: String(count) })
  return { code: 0, stdout: `style: ${basename(full)} (${count} values, ${theme.scheme})\n` }
}

function mimeOf(name: string): string {
  if (name.endsWith('.md')) return 'text/markdown;charset=utf-8'
  if (name.endsWith('.txt')) return 'text/plain;charset=utf-8'
  if (name.endsWith('.pdf')) return 'application/pdf'
  if (name.endsWith('.json')) return 'application/json'
  if (name.endsWith('.mp3')) return 'audio/mpeg'
  if (name.endsWith('.m4a') || name.endsWith('.aac')) return 'audio/aac'
  if (name.endsWith('.ogg') || name.endsWith('.oga') || name.endsWith('.opus')) return 'audio/ogg'
  if (name.endsWith('.wav')) return 'audio/wav'
  if (name.endsWith('.flac')) return 'audio/flac'
  return 'application/octet-stream'
}

function option(args: string[], flag: string): string {
  const index = args.indexOf(flag)
  return index >= 0 ? args[index + 1] ?? '' : ''
}

/** `-L`, `-R`, `-U` or `-D` in any position, as a pane direction. */
function paneFlag(args: string[]): PaneDir | null {
  const found = args.find((arg) => arg === '-L' || arg === '-R' || arg === '-U' || arg === '-D')
  return found ? (found.slice(1) as PaneDir) : null
}

function kind(ctx: ShellCtx, path: string): 'dir' | 'file' | null {
  try {
    return ctx.rt.fs.stat(ctx.user, path).type === 'dir' ? 'dir' : 'file'
  } catch {
    return null
  }
}

/** Pad to a column, keeping at least one space when the text is wider than the column. */
function col(text: string, width: number): string {
  return padEndDisplay(text, width) + (displayWidth(text) >= width ? ' ' : '')
}

/**
 * Fit text into exactly `width` cells: elide with `…` when it is too long, pad
 * when it is short. A column that silently overflowed would move every cell
 * after it, which is what makes a table stop being a table.
 */
function fit(text: string, width: number): string {
  if (displayWidth(text) <= width) return padEndDisplay(text, width)
  if (width <= 1) return '…'
  let out = ''
  // Build the visible part cell by cell, so a wide character is dropped whole
  // instead of being cut in half.
  for (const char of text) {
    if (displayWidth(out + char) > width - 1) break
    out += char
  }
  return `${out}…${' '.repeat(Math.max(0, width - displayWidth(out) - 1))}`
}
