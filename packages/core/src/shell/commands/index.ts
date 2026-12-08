import { padEndDisplay } from '../../kernel/text'
import type { CommandResult } from '../context'
import { artCommands } from './art'
import { figletCommands } from './figlet'
import { fileCommands } from './fs'
import { fireCommands } from './fire'
import { funCommands } from './fun'
import { imageCommands } from './tiv'
import { netCommands } from './net'
import { socketCommands } from './nc'
import { runCommands } from './run'
import { siteCommands } from './site'
import { systemCommands } from './system'
import { textCommands } from './text'
import { toyCommands } from './toys'
import { viewCommands } from './view'
import type { CommandSpec } from './types'

/**
 * Command table.
 * Add a command by appending one entry in the matching group file.
 * help, man, and tab completion all read this table.
 */
const specs: CommandSpec[] = [
  ...fileCommands,
  ...textCommands,
  ...artCommands,
  ...figletCommands,
  ...fireCommands,
  ...systemCommands,
  ...runCommands,
  ...netCommands,
  ...socketCommands,
  ...siteCommands,
  ...funCommands,
  ...toyCommands,
  ...imageCommands,
  ...viewCommands,
].map(wrap)
for (const spec of metaCommands(specs)) specs.push(wrap(spec))

/**
 * The short help is a path, not an inventory. Everything not named here is
 * `more`: real, but not the first screen. `hidden` is the deeper machine �
 * the account story, the sockets, the text plumbing and the toys � kept out of
 * the short help and Tab completion so the front door stays quiet.
 */
const CORE = new Set([
  'help',
  'ls',
  'cd',
  'cat',
  'open',
  'home',
  'vim',
  'mail',
  'man',
  'clear',
])

const HIDDEN = new Set([
  // The account and permission story: a hidden trail, not the front desk.
  'su',
  'sudo',
  'passwd',
  'login',
  'logout',
  'capsh',
  'umask',
  'chmod',
  'chown',
  'free',
  'du',
  'df',
  'ps',
  'uname',
  'hostname',
  'date',
  'id',
  'restore',
  // The ada puzzle and the two-pane socket.
  'ip',
  'ss',
  'nc',
  'ssh',
  'curl',
  // Text plumbing that only scripts need.
  'printf',
  'seq',
  'basename',
  'dirname',
  'tee',
  'cut',
  'tr',
  'true',
  'false',
  // Devices and theme: browser extras, not shell basics.
  'style',
  'mount',
  'umount',
  // Deeper shell features; still reachable by name.
  'source',
  'alias',
  'unalias',
  'export',
  'env',
  'functions',
  'unfunction',
  // Toys: keep the signature four, hide the rest.
  'aafire',
  'anim',
  'apt-get',
  'banner',
  'cal',
  'cowthink',
  'frame',
  'hollywood',
  'make',
  'matrix',
  'rev',
  'sl',
  'yes',
])

for (const spec of specs) {
  spec.tier = CORE.has(spec.name) ? 'core' : HIDDEN.has(spec.name) ? 'hidden' : 'more'
}

const map = new Map<string, CommandSpec>()
for (const spec of specs) {
  if (map.has(spec.name)) throw new Error(`duplicate command ${spec.name}`)
  map.set(spec.name, spec)
}

export function lookup(name: string): CommandSpec | undefined {
  return map.get(name)
}

/**
 * Command names for completion. Hidden commands are omitted by default so a
 * visitor is not handed the whole machine at the first Tab; `lookup` and `man`
 * still find every entry.
 */
export function commandNames(includeHidden = true): string[] {
  return specs
    .filter((spec) => includeHidden || spec.tier !== 'hidden')
    .map((spec) => spec.name)
    .sort()
}

export function allCommands(): CommandSpec[] {
  return [...specs]
}

function wrap(spec: CommandSpec): CommandSpec {
  return {
    ...spec,
    run(ctx, args, stdin) {
      try {
        const result = spec.run(ctx, args, stdin)
        if (result instanceof Promise) return result.catch((err) => failed(spec.name, err))
        return result
      } catch (err) {
        return failed(spec.name, err)
      }
    },
  }
}

function failed(name: string, err: unknown): CommandResult {
  const message = err instanceof Error ? err.message : String(err)
  const text = message.endsWith('\n') ? message : `${message}\n`
  return { code: 1, stderr: text.startsWith(`${name}:`) ? text : `${name}: ${text}` }
}

const labels = [
  ['file', 'files'],
  ['text', 'text'],
  ['system', 'system'],
  ['site', 'site'],
] as const

const GUIDE = `Pages
  [1;33m/home/owner[0m                     about, projects, notes, resume
  hello                           the greeting, then this front page
  cat about.txt                   
  vim about.txt                   
  md about.md                     open markdown file in browser
  pdf about.pdf                   open pdf file in browser
  wget about.pdf                  download, including pdf

Guestbook
  [1;33mYour home directory is the guestbook. Just write a file here.[0m
  cat about.txt                     the guide, in your own home
  vim your-name.txt                 write your note
  scp                               upload files from this computer
  cp /home/owner/a.txt b.txt        copy a page into your note
  mv old.txt new.txt                move or rename
  mail status                      show the staging area
  mail --user you@example.com       set the address the owner can reply to
  mail -m "subject"
  mail add .                       stage text files in this directory
  mail push                        needs an address, so nothing is anonymous
  mail reset                       unstage everything
  Text files are staged by mail add . Binary uploads stay in your browser; wget downloads them.
  echo "question" | mail add /home/owner/about.txt   comment on a page without attaching it
  The note stays in your browser. Mail push notifies the owner. It is not published.
  cd ../owner                       my home: notes, works, music
  cd ../ada                         a friend's home, readable too

Scratch
  ~                           /tmp/<you>, this browser only

Scripts and art
  [1;33msh script.sh[0m                   run a file of shell lines
  sh -x script.sh                  ... printing each line first
  tour / garden / rain / skin      the scripts this machine ships
  cat /usr/local/bin/tour          read one; it is a text file
  A file on PATH that starts with #! runs by its bare name.

Toys
  [1;33mfortune | cowsay[0m             a proverb, said by a cow
  fortune | cowsay | lolcat        and in rainbow
  [1;33mfortune | figlet[0m             the same proverb, set in a typeface
  figlet -L                        the fonts in /usr/share/figlet
  figlet -f small -w 60 hello      pick a font, wrap the block
  cat /usr/share/figlet/standard.flf   the typeface is a text file
  lolcat -f 2 -S 3 file            colour, its speed and its offset
  fortune -l                       the proverb files, and where they live
  fortune -f tao / fortune 2       one file, or one entry you can cite
  cowsay -l                        the cows; -f tux, -f cat, -f daemon
  cowsay -e "^^" -W 20 hi          the eyes, the width of the bubble
  cat /usr/share/cowsay/tux.cow    a cow is ASCII in a text file
  cat /usr/share/fortune/tao.fortune   so is a proverb; % separates them

Pictures
  [1;33mtiv photo.jpg[0m                 draw it in cells, two pixels per character
  tiv -w 40 -h 12 photo.jpg        a size of your own; the aspect is kept
  tiv ../ada/'Otis Steel Company.jpg'    a portrait, half a screen tall
  sh ../ada/'Otis Steel Company.jpg'     running a picture runs its trailer
  A picture can carry a script after its end marker. tiv draws it, never runs it.

This terminal is equipped with [1;33mtmux and vim[0m.
Keys
  Up/Down                     history
  Tab                         complete
  Ctrl-L                      clear
  Ctrl-D                      close this pane
  Ctrl-C                      cancel the line

Ctrl-b, then
  %                           split left/right
  "                           split up/down
  arrows or hjkl              move
  Alt+arrows                  resize the pane
  x                           close pane
  c                           new window
  &                           close window
  n / p                       next / previous window
  0-9                         select window
  tmux list-windows           the same table from the shell

Some commands are not listed here. Read the files, or try a name with man.

man <command> prints a longer description.

`

function metaCommands(all: CommandSpec[]): CommandSpec[] {
  return [
    {
      name: 'help',
      group: 'site',
      summary: 'site guide and commands',
      usage: 'help [command] | help all',
      manual:
        'Without an argument, prints the short list. `help all` opens the full guide in the pager: space or f pages down, b pages up, j/k move, g/G jump, q quits. A command name prints just that entry.',
      run(_ctx, args) {
        const name = args[0]
        if (name && name !== 'all') {
          const spec = all.find((item) => item.name === name)
          if (!spec) return { code: 1, stderr: `help: ${name}: not found\n` }
          return { code: 0, stdout: `${spec.name} - ${spec.summary}\n  ${spec.usage}\n\n${spec.manual}\n` }
        }
        // The short list is the welcome mat: enough to start reading, nothing
        // about mount tables, sockets or the account story.
        if (!name) {
          const short: [string, string][] = [
            ['hello', 'start here: the greeting and the front page'],
            ['index', 'the map of the sections'],
            ['ls', 'list this directory'],
            ['cat', 'read a file'],
            ['cd', 'move'],
            ['open', 'work / notes / log / about'],
            ['home', 'the front page'],
            ['vim', 'write a note'],
            ['mail', 'send it'],
            ['man', 'one command, in full'],
            ['tour', 'a thirty-second walk'],
            ['help all', 'the whole guide'],
          ]
          const lines = [
            '\x1b[1mhome\x1b[0m  a personal homepage you read through a shell.',
            '',
            ...short.map(([cmd, summary]) => `  ${padEndDisplay(cmd, 10)}${summary}`),
            '',
            "Type 'help <command>' for one entry.",
          ]
          return { code: 0, stdout: `${lines.join('\n')}\n` }
        }
        // `help all`: the whole machine, in the pager. The short list above is
        // the path; this is what a reader asks for when they want the map.
        const intro = `\x1b[1mhome\x1b[0m  a personal homepage you read through a shell.
Type 'home' for the front page; every numbered row is clickable.

\x1b[34mColumns
  home        the statement and the index
  work        honors, current work, archive, research
  notes       reading notes, one click per note
  log         how this machine was built
  about       the longer statement, CV and contact
  index       the map of the sections and the directories behind them

Keys
  q           close a page or this guide
  space / b   page down / up in this guide
  1-4         switch column while a page is open
  Ctrl-b then % or "   split the pane

Type 'help <command>' for one entry, 'man <command>' for the long form.\x1b[0m`
        const lines = [intro, '', GUIDE.trimEnd(), '', 'Commands', '']
        for (const [group, label] of labels) {
          lines.push(label)
          for (const spec of all.filter((item) => item.group === group && item.tier !== 'hidden')) {
            lines.push(`  ${padEndDisplay(spec.name, 12)}${spec.summary}`)
          }
          lines.push('')
        }
        return { code: 0, pager: `${lines.join('\n').trimEnd()}\n` }
      },
    },
    {
      name: 'man',
      group: 'site',
      summary: 'describe a command',
      usage: 'man command',
      manual: 'Print the usage and description of one command.',
      run(_ctx, args) {
        const spec = all.find((item) => item.name === args[0])
        if (!spec) return { code: 1, stderr: `man: no entry for ${args[0] ?? ''}\n` }
        return { code: 0, stdout: `${spec.name}\n\nSYNOPSIS\n  ${spec.usage}\n\n${spec.manual}\n` }
      },
    },
    {
      name: 'which',
      group: 'site',
      summary: 'locate a command',
      usage: 'which command',
      manual: 'Look up a name in the built-in command table, then in this pane\'s functions and aliases.',
      run(ctx, args) {
        const name = args[0]
        if (!name) return { code: 1, stderr: 'which: missing command\n' }
        if (all.some((item) => item.name === name)) return { code: 0, stdout: `${name}\n` }
        if (name in ctx.functions) return { code: 0, stdout: `${name} (function)\n` }
        if (name in ctx.aliases) return { code: 0, stdout: `${name} (alias)\n` }
        return { code: 1, stderr: `which: ${name}: not found\n` }
      },
    },
  ]
}
