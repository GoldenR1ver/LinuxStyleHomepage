/**
 * A socket, as far as this machine can have one.
 *
 * There is no `socket(2)` here and no kernel to hold a file descriptor: a
 * process is a function call and I/O is a string. So a "connection" is two
 * mailboxes and a shared table, and it is honest about what that means:
 *
 *   - it works between two panes of the same page, because they share `Runtime`
 *   - it does not cross a tab or a machine, because nothing here does
 *   - it is not a file: it cannot be `ls`ed, only connected to
 *
 * The point is not to pretend this is TCP. The point is that `nc -l 7777` in one
 * pane and a redirect to `/dev/tcp/127.0.0.1/7777` in the other really do move
 * bytes between them, so the shape of a reverse shell can be studied at home
 * without any of the parts that make it dangerous.
 */
export interface Wire {
  /** Who is on the other end, for a banner such as "Connection from 127.0.0.1". */
  readonly peer: string
  /** Send text. Dropped when the far end has closed, the way a broken pipe is. */
  write(text: string): void
  /** The next chunk, or null once the far end has closed. Waits if there is none yet. */
  read(): Promise<string | null>
  /** Everything buffered right now, without waiting. */
  drain(): string
  close(): void
}

export interface Listener {
  readonly port: number
  /** Resolves with the first connection to arrive. */
  accept(): Promise<Wire>
  close(): void
}

export interface SocketTable {
  /** Start listening. A port already in use is refused, as bind(2) would refuse it. */
  listen(port: number): Listener | null
  /** Connect to a listener on this page, or null when nothing is listening. */
  connect(port: number): Wire | null
  /** Ports with a listener right now, for `ss`. */
  listening(): number[]
}

/** One direction of a connection: a queue plus at most one reader waiting on it. */
class Mailbox {
  private chunks: string[] = []
  private waiting: ((value: string | null) => void) | null = null
  private shut = false

  push(text: string) {
    if (this.shut || !text) return
    const reader = this.waiting
    if (reader) {
      this.waiting = null
      reader(text)
      return
    }
    this.chunks.push(text)
  }

  read(): Promise<string | null> {
    const ready = this.chunks.shift()
    if (ready !== undefined) return Promise.resolve(ready)
    if (this.shut) return Promise.resolve(null)
    return new Promise((resolve) => {
      this.waiting = resolve
    })
  }

  take(): string {
    const all = this.chunks.join('')
    this.chunks = []
    return all
  }

  close() {
    this.shut = true
    const reader = this.waiting
    this.waiting = null
    reader?.(null)
  }
}

/**
 * The two ends of one connection.
 *
 * The first is the listener's: it reads what the client wrote and writes back.
 * The second is the client's, which is the mirror of it. Both are the same type,
 * because a socket does not know which end it is.
 */
function pair(port: number): [Wire, Wire] {
  const toListener = new Mailbox()
  const toClient = new Mailbox()
  const label = `127.0.0.1:${port}`
  const end = (outgoing: Mailbox, incoming: Mailbox, peer: string): Wire => ({
    peer,
    write: (text) => outgoing.push(text),
    read: () => incoming.read(),
    drain: () => incoming.take(),
    close: () => {
      incoming.close()
      outgoing.close()
    },
  })
  return [end(toClient, toListener, label), end(toListener, toClient, `client of ${label}`)]
}

export function createSockets(): SocketTable {
  const listeners = new Map<number, { accept: (wire: Wire) => void; closed: boolean }>()

  return {
    listen(port: number) {
      if (listeners.has(port)) return null
      let resolveAccept: ((wire: Wire) => void) | null = null
      const queued: Wire[] = []
      const entry = {
        accept: (wire: Wire) => {
          const waiting = resolveAccept
          resolveAccept = null
          if (waiting) waiting(wire)
          else queued.push(wire)
        },
        closed: false,
      }
      listeners.set(port, entry)
      return {
        port,
        accept: () => {
          const ready = queued.shift()
          if (ready) return Promise.resolve(ready)
          return new Promise((resolve) => {
            resolveAccept = resolve
          })
        },
        close: () => {
          entry.closed = true
          listeners.delete(port)
        },
      }
    },

    connect(port: number) {
      const entry = listeners.get(port)
      if (!entry || entry.closed) return null
      // `pair` returns the listener's end first. The listener gets that one; the
      // caller gets the client's. Swapping them is a hang with no error, because
      // each side then waits on a mailbox nobody writes to.
      const [server, client] = pair(port)
      entry.accept(server)
      return client
    },

    listening: () => [...listeners.keys()].sort((a, b) => a - b),
  }
}

/** The host and port in a `/dev/tcp/HOST/PORT` path, or null when the path is not one. */
export function tcpTarget(path: string): { host: string; port: number } | null {
  const match = /^\/dev\/tcp\/([^/]+)\/(\d+)$/.exec(path)
  if (!match?.[1] || !match[2]) return null
  const port = Number(match[2])
  if (!Number.isInteger(port) || port < 1 || port > 65535) return null
  return { host: match[1], port }
}
