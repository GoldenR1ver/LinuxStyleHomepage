import { FsError } from '../../kernel/vfs'
import type { CommandResult, ShellCtx } from '../context'
import type { CommandSpec } from './types'
import { errorMessage, resolvePath } from './helpers'

/**
 * Batch files.
 *
 * A script is a text file of ordinary shell lines, so it needs no new syntax:
 * `echo`, `cd`, an `if`-free pipeline, `style`, `mount` all already work. The
 * only thing this file adds is the loop that feeds the lines to the same
 * `runLine` a typed command goes through, which is why a script and a keypress
 * can never behave differently.
 *
 * A shebang (`#!`) and blank lines and `#` comments are skipped. Positional
 * parameters come from the arguments after the path, so `$1`, `$2` and `$#`
 * work exactly as they do in a function.
 */
const SHEBANG = /^#!/
/** How deep a script may call another. Below the function limit, so a loop fails fast. */
export const MAX_SCRIPT_DEPTH = 4
/** A file longer than this is a mistake, not a script. */
export const MAX_SCRIPT_LINES = 400

export interface ScriptRun {
  trace?: boolean
  /** Stop at the first line that fails, the way `sh -e` does. */
  strict?: boolean
  /**
   * Keep the functions and aliases the file defined. `source` does; `sh` does
   * not, because a real shell runs a script in a subshell of its own.
   */
  keepDefinitions?: boolean
}

/**
 * Run a file as a script. Returns everything the lines printed, in order.
 *
 * The depth guard lives in `ctx.env` rather than module state, so two panes
 * cannot borrow each other's budget and a `sh` inside `sudo` still counts.
 */
export async function runScript(ctx: ShellCtx, raw: string, argv: string[], opts: ScriptRun = {}): Promise<CommandResult> {
  const path = resolvePath(ctx, raw)
  let text: string
  try {
    const node = ctx.rt.fs.read(ctx.user, path)
    // A picture with a script after its end marker is a script whose first part
    // is not text. Only the trailer is run; the bytes before it are the picture.
    if (node.script) text = node.script
    else if (node.encoding !== 'utf8') throw new FsError('EINVAL', `${raw}: binary file, not a script`)
    else text = node.content
  } catch (err) {
    return { code: 1, stderr: `sh: ${raw}: ${errorMessage(err)}\n` }
  }

  const lines = text
    .split(/\r?\n/)
    .filter((line) => line.trim() && !line.trim().startsWith('#') && !SHEBANG.test(line.trim()))
  if (lines.length > MAX_SCRIPT_LINES) {
    return { code: 1, stderr: `sh: ${raw}: ${lines.length} lines is more than a script (${MAX_SCRIPT_LINES})\n` }
  }

  const depth = Number(ctx.env.SH_DEPTH ?? '0')
  if (depth >= MAX_SCRIPT_DEPTH) {
    return { code: 1, stderr: `sh: ${raw}: a script may not start ${MAX_SCRIPT_DEPTH} more scripts deep\n` }
  }
  if (!ctx.reexec) return { code: 1, stderr: 'sh: this shell cannot run a nested line\n' }

  let stdout = ''
  let stderr = ''
  let code = 0
  /**
   * A script may open a page (`hello` prints a greeting, then `home`). The last
   * document a line produced is the one the pane shows, the same rule a typed
   * line follows.
   */
  let stage: CommandResult['stage']
  const previousArgs = ctx.args
  const previousCwd = ctx.cwd
  const previousFunctions = { ...ctx.functions }
  const previousAliases = { ...ctx.aliases }
  ctx.args = argv
  ctx.env.SH_DEPTH = String(depth + 1)
  // `$0` in a script is the script's own name, the way a shell sets it.
  ctx.env.SH_SOURCE = path
  try {
    for (const line of lines) {
      const command = line.trim()
      if (opts.trace) stdout += `+ ${command}\n`
      const result = await ctx.reexec(command)
      if (result.stdout) stdout += result.stdout
      if (result.stderr) stderr += result.stderr
      if (result.stage) stage = result.stage
      code = result.code
      if (result.exitPane || result.logout) break
      // A bare `exit` inside a script ends the script, not the login.
      if (code !== 0 && opts.strict) break
    }
  } finally {
    ctx.args = previousArgs
    ctx.cwd = previousCwd
    if (!opts.keepDefinitions) {
      // A script runs in a child shell, so what it defined leaves with it. This
      // is also a guard: a library sourced at login must not be shadowed by a
      // helper an untrusted script happened to define.
      ctx.functions = previousFunctions
      ctx.aliases = previousAliases
    }
    if (depth > 0) ctx.env.SH_DEPTH = String(depth)
    else delete ctx.env.SH_DEPTH
    delete ctx.env.SH_SOURCE
  }

  return stage ? { code, stdout, stderr, stage } : { code, stdout, stderr }
}

/**
 * The script a command name resolves to, or null.
 *
 * Two ways a file can be a program here:
 *
 *   - text that starts with `#!` — a shebang, the POSIX way
 *   - a picture with a script after its end marker — a polyglot, which is not
 *     POSIX at all but is a real technique: the decoder stops at the end of the
 *     image and the shell reads the trailer
 *
 * A name with a slash in it is a path, so `./photo.jpg` runs the trailer without
 * being on PATH. Asking for a file by name and getting "command not found" when
 * the file is right there would be the unhelpful answer.
 */
export function scriptOnPath(ctx: ShellCtx, name: string): string | null {
  const candidates = name.includes('/')
    ? [name]
    : (ctx.env.PATH ?? '/bin')
        .split(':')
        .filter(Boolean)
        .map((dir) => `${dir}/${name}`)

  for (const candidate of candidates) {
    const path = resolvePath(ctx, candidate)
    let node
    try {
      node = ctx.rt.fs.stat(ctx.user, path)
    } catch {
      continue
    }
    if (node.type !== 'file') continue
    try {
      const file = ctx.rt.fs.read(ctx.user, path)
      // A picture that carries a script: only the build can see its trailer.
      if (node.encoding === 'binary') {
        if (file.script) return path
        continue
      }
      // A shebang is how a text file says "run me as a script"; a page without
      // one is content, and `cat` is the way to read it.
      if (file.content.startsWith('#!')) return path
    } catch {
      continue
    }
  }
  return null
}

/** The text to run for a path: a shebang body, or a picture's trailer. */
export function scriptBody(ctx: ShellCtx, path: string): string | null {
  try {
    const file = ctx.rt.fs.read(ctx.user, path)
    if (file.script) return file.script
    return file.encoding === 'utf8' ? file.content : null
  } catch {
    return null
  }
}

export const runCommands: CommandSpec[] = [
  {
    name: 'sh',
    group: 'system',
    summary: 'run a file of shell lines, or hand a shell to a connection',
    usage: 'sh [-x] [-e] file|- [args...]   |   sh -i >& /dev/tcp/HOST/PORT 0>&1',
    manual: [
      'Run a text file as a shell script. Each line goes through the same interpreter a typed line does, so pipes, redirects, aliases, functions and every builtin work inside it.',
      '-x  print each line before it runs, prefixed with "+", the way sh -x does',
      '-e  stop at the first line that fails',
      'A line starting with #, a blank line and a shebang line are skipped. The arguments after the file become $1, $2, ..., and $# is their count. A file named - is read from stdin.',
      'A script may start another script, four deep. A file on PATH that begins with "#!" can also be run by its own name, so a script installed as /usr/local/bin/tour runs as just "tour".',
      '',
      '-i  interactive over a connection. This is the reverse-shell shape:',
      '',
      '      sh -i >& /dev/tcp/127.0.0.1/7777 0>&1',
      '',
      '    the output goes down the socket and the input is read back from it, so',
      '    whoever holds the other end of `nc -l 7777` gets a shell. The prompt',
      '    they see is the one the listener echoes, not this pane.',
      '    What -i does NOT do is spawn anything: it is this same pane, blocking on',
      '    a mailbox in the page. Two panes, one page, no second machine.',
    ].join('\n'),
    readsStdin: (args) => {
      const files = args.filter((arg) => !arg.startsWith('-'))
      if (args.includes('-i')) return false
      return files.length === 0 || args.includes('-')
    },
    async run(ctx, args, stdin) {
      let trace = false
      let strict = false
      let interactive = false
      const rest: string[] = []
      for (const arg of args) {
        if (arg === '-x') trace = true
        else if (arg === '-e') strict = true
        else if (arg === '-i') interactive = true
        else if (arg === '--') continue
        else if (arg.startsWith('-') && arg !== '-') throw new FsError('EINVAL', `invalid option -- ${arg.slice(1)}`)
        else rest.push(arg)
      }
      if (interactive) return interactiveShell(ctx, rest)
      const target = rest.shift()
      if (target === undefined) throw new FsError('EINVAL', 'usage: sh [-x] [-e] file|- [args...]')

      if (target === '-') {
        // A piped script has no path, so it cannot set $0; it runs in place.
        const lines = stdin.split(/\r?\n/).filter((line) => line.trim() && !line.trim().startsWith('#'))
        let stdout = ''
        let stderr = ''
        let code = 0
        for (const line of lines) {
          if (trace) stdout += `+ ${line.trim()}\n`
          const result = await ctx.reexec?.(line.trim())
          if (!result) return { code: 1, stderr: 'sh: this shell cannot run a nested line\n' }
          stdout += result.stdout ?? ''
          stderr += result.stderr ?? ''
          code = result.code
          if (code !== 0 && strict) break
        }
        return { code, stdout, stderr }
      }
      return runScript(ctx, target, rest, { trace, strict })
    },
  },
  {
    name: 'source',
    group: 'system',
    summary: 'read a file of shell lines into this shell',
    usage: 'source file [args...]',
    manual:
      'The same loop as sh, with one difference that matters: definitions stay. A function or alias set by a sourced file is in this pane afterwards, which is how you keep a library of helpers in one file and load it at login. A script run with sh keeps nothing.',
    async run(ctx, args) {
      const target = args[0]
      if (!target) throw new FsError('EINVAL', 'usage: source file [args...]')
      return runScript(ctx, target, args.slice(1), { keepDefinitions: true })
    },
  },
]

/**
 * `sh -i` over a connection: a shell whose input and output are one socket.
 *
 * This is the reverse shell's shape, and the honest part is what it is not: no
 * new process, no fork, no detached session. It is this pane, awaiting a mailbox
 * that another pane writes into. `ps` shows no second shell because there is no
 * second shell — the transcript is the proof, and the model is not.
 */
async function interactiveShell(ctx: ShellCtx, rest: string[]): Promise<CommandResult> {
  const wire = ctx.wire
  if (!wire) {
    return {
      code: 1,
      stderr: 'sh: -i needs a connection; try sh -i >& /dev/tcp/127.0.0.1/7777 0>&1\n',
    }
  }
  if (rest.length) return { code: 1, stderr: 'sh: -i takes no file\n' }
  if (!ctx.reexec) return { code: 1, stderr: 'sh: this shell cannot run a nested line\n' }

  const prompt = `${ctx.user.name}@home:${ctx.cwd}${ctx.user.uid === 0 ? '#' : '$'} `
  let code = 0
  wire.write(prompt)
  for (;;) {
    const line = await wire.read()
    if (line === null) break
    const command = line.replace(/\r?\n$/, '').trim()
    if (!command) {
      wire.write(prompt)
      continue
    }
    if (command === 'exit' || command === 'logout') {
      wire.write('logout\n')
      // Leaving on purpose is a success, whatever the last command returned.
      code = 0
      break
    }
    const result = await ctx.reexec(command)
    code = result.code
    // Only stdout goes down the wire: stderr is the far end's business too, so
    // both really do have to travel, unlike the local case where the pane splits
    // them into two colours.
    const text = `${result.stdout ?? ''}${result.stderr ?? ''}${result.pager ?? ''}`
    if (text) wire.write(text)
    wire.write(prompt)
    if (result.exitPane || result.logout) break
  }
  return { code, stdout: '' }
}
