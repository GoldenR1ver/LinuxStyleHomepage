import { FsError } from '../../kernel/vfs'
import type { Wire } from '../../net/socket'
import type { ShellCtx } from '../context'
import type { CommandSpec } from './types'

/**
 * `nc`: one end of a connection, for studying what the two ends of a shell are.
 *
 * The listener is the interesting end. `nc -l 7777` holds the port open in this
 * page and waits; when another pane redirects to `/dev/tcp/127.0.0.1/7777`, the
 * two are wired together and bytes start moving. What you get is a real
 * connection between two panes — a real one in the only sense this machine has,
 * since both panes are functions sharing one `Runtime`.
 *
 * The loop alternates on purpose: print whatever arrived, then read one line
 * from the person at the keyboard. Both sides blocking on a promise would need a
 * scheduler, and this shell has none.
 */
const PORT_MIN = 1024
const PORT_MAX = 65535

function port(raw: string | undefined): number {
  const value = Number(raw)
  if (!Number.isInteger(value) || value < PORT_MIN || value > PORT_MAX) {
    throw new FsError('EINVAL', `nc: ${raw ?? ''}: a port is ${PORT_MIN}..${PORT_MAX}`)
  }
  return value
}

export const socketCommands: CommandSpec[] = [
  {
    name: 'nc',
    group: 'site',
    summary: 'listen on a port, or connect to one',
    usage: 'nc -l [-p] PORT | nc PORT [text...]',
    manual: [
      'One end of a connection between panes. There is no TCP here: the two panes',
      'share one Runtime, and a socket is two mailboxes in it. That is enough to',
      'study the shape of a connection, which is the point.',
      '',
      '  nc -l 7777              listen; the port shows in `ss` while it waits',
      '  nc -l -p 7777           the same, spelled the way netcat prints it',
      '  nc 7777 hello           connect and send one line; print the reply',
      '',
      'While listening, a line you type is sent to the other end, and anything the',
      'other end sends is printed here. Ctrl-D ends the session.',
      '',
      'The other end is a redirect:',
      '',
      '  echo hi > /dev/tcp/127.0.0.1/7777      writes into the connection',
      '  sh -i >& /dev/tcp/127.0.0.1/7777 0>&1  hands a shell to it (see man sh)',
      '',
      'Hosts are ignored: /dev/tcp/anything/7777 is this page. There is no route to',
      'another machine, and pretending there were would be the one dishonest thing',
      'a terminal could do.',
    ].join('\n'),
    run: async (ctx, args) => {
      let listen = false
      let target: string | undefined
      const words: string[] = []
      for (let i = 0; i < args.length; i++) {
        const arg = args[i] ?? ''
        if (arg === '-l' || arg === '--listen') {
          listen = true
          continue
        }
        if (arg === '-p') {
          target = args[++i]
          continue
        }
        if (arg === '-v' || arg === '-vv') continue
        if (arg.startsWith('-') && arg !== '-') throw new FsError('EINVAL', `nc: invalid option -- ${arg.slice(1)}`)
        if (target === undefined) target = arg
        else words.push(arg)
      }
      if (target === undefined) throw new FsError('EINVAL', 'nc: usage: nc -l [-p] PORT | nc PORT [text...]')

      if (listen) return listenOn(ctx, port(target), words.length === 0)
      return connectOnce(ctx, port(target), words.join(' '))
    },
  },
]

/** Hold the port, wait for one connection, then trade lines until Ctrl-D. */
async function listenOn(ctx: ShellCtx, port: number, ask: boolean) {
  const listener = ctx.rt.net.listen(port)
  if (!listener) return { code: 1, stderr: `nc: listen on 0.0.0.0:${port}: Address already in use\n` }

  // A page prints as it goes; a test has no host writer, so the transcript is
  // buffered and returned instead. One of the two is always empty.
  let buffer = ''
  const say = (text: string) => {
    if (ctx.host.write) ctx.host.write(text)
    else buffer += text
  }

  say(`listening on 0.0.0.0:${port}\n`)
  say(`(another pane can reach /dev/tcp/127.0.0.1/${port}; Ctrl-D here ends the session)\n`)

  let wire: Wire
  try {
    wire = await listener.accept()
  } catch {
    listener.close()
    return { code: 1, stderr: 'nc: the listener was closed\n' }
  }
  say(`Connection from ${wire.peer}.\n`)

  const conversational = ask && typeof ctx.host.askLine === 'function'
  try {
    for (;;) {
      // Take whatever is pending, and notice a closure: a short race is enough,
      // because the far end either has something queued or is gone.
      const first = await raceRead(wire, 60)
      if (first === null) break
      if (first) {
        say(first)
        const more = await readUntilQuiet(wire, 60)
        if (more) say(more)
      }

      if (!conversational) {
        // Nobody at a keyboard: read until the far end closes, so a script or a
        // test can still drive the session.
        const line = await wire.read()
        if (line === null) break
        say(line)
        continue
      }

      const line = await ctx.host.askLine?.('nc> ')
      if (line === null || line === undefined) break
      wire.write(`${line}\n`)
      // Read until the far end goes quiet. A fixed pause is either too short (the
      // reply arrives after the next prompt) or too long (every line drags), and
      // the far end cannot tell us how much it is about to send.
      const reply = await readUntilQuiet(wire)
      if (reply) say(reply)
    }
  } finally {
    wire.close()
    listener.close()
  }
  say('\nConnection closed.\n')
  return { code: 0, stdout: buffer }
}

/** One read with a deadline: a chunk, null for a closed far end, undefined for silence. */
async function raceRead(wire: Wire, wait: number): Promise<string | null | undefined> {
  return Promise.race([
    wire.read(),
    new Promise<undefined>((resolve) => setTimeout(() => resolve(undefined), wait)),
  ])
}

/**
 * Read until nothing has arrived for `quiet` ms, or `budget` runs out.
 *
 * The far end is a shell: it answers with its output and then a prompt, and it
 * cannot say in advance how many chunks that is. Two constants, both short, are
 * better than one sleep and a guess.
 */
async function readUntilQuiet(wire: Wire, quiet = 90, budget = 2000): Promise<string> {
  let text = ''
  const started = Date.now()
  for (;;) {
    const chunk = await Promise.race([
      wire.read(),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), quiet)),
    ])
    if (chunk === null) return text
    text += chunk
    if (Date.now() - started > budget) return text
  }
}

/** Connect, send one line, print whatever comes back, hang up. */async function connectOnce(ctx: ShellCtx, port: number, text: string) {
  const wire = ctx.rt.net.connect(port)
  if (!wire) return { code: 1, stderr: `nc: connect to 127.0.0.1 port ${port}: Connection refused\n` }
  try {
    wire.write(text ? `${text}\n` : '')
    const reply = await Promise.race([
      wire.read(),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 400)),
    ])
    return { code: 0, stdout: reply ?? '' }
  } finally {
    wire.close()
  }
}
