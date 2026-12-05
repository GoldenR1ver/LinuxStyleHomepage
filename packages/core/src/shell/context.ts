import type { User } from '../kernel/types'
import type { Runtime } from '../app/runtime'
import type { PageModel } from '../site/pages'
import type { Wire } from '../net/socket'

/** One file chosen from the visitor's computer. */
export interface PickedFile {
  name: string
  type: string
  size: number
  /** Read only after the size check, so a huge file is never loaded into memory. */
  read: () => Promise<ArrayBuffer>
}

export interface PickOptions {
  multiple?: boolean
  accept?: string
}

/** What a command may ask the terminal for. The UI answers; the shell never draws. */
export interface Host {
  /** null means Ctrl-C. Ctrl-D resolves with the text entered so far, which may be empty. */
  readStdin(): Promise<string | null>
  askSecret(prompt: string): Promise<string | null>
  /** null means the chooser was dismissed. */
  pickFiles(options?: PickOptions): Promise<PickedFile[] | null>
  /**
   * One line, with a visible label, like a prompt inside a program.
   * null means Ctrl-C or Ctrl-D. A real terminal may leave this out.
   */
  askLine?: (prompt: string) => Promise<string | null>
  /**
   * Print while a command is still running, for the one case that needs it: a
   * listener that shows what arrives as it arrives. Absent, output is buffered
   * and returned when the command ends.
   */
  write?: (text: string) => void
  /**
   * Decode a picture and hand back the text that draws it in cells.
   *
   * Only a page can do this: the pixels live behind a URL and the decoding is
   * the browser's. `cols` and `rows` in characters; the result is ANSI with
   * truecolour, one half-block per cell. A terminal with no display of its own
   * leaves this out, and `tiv` says so.
   */
  image?: (src: string, cols: number, rows: number) => Promise<string | null>
  /** Restyling is a page capability. A real terminal leaves this out. */
  style?: HostStyle
  /** Playing a track is a page capability too. A real terminal leaves this out. */
  audio?: HostAudio
}

/**
 * The page can swap its own stylesheet; the shell only names a style. The shell
 * says "style", the page calls the file a "theme"; one list, two words.
 *
 * A theme is a value table (see `core/style/theme.ts`), which is what makes the
 * three mutators below possible: pick a whole table, overlay a few names on it,
 * or drop the overlay. `apply`/`reset` are optional because a page that can only
 * switch among its own themes is still a valid host.
 */
export interface HostStyle {
  /** In the order the numbers count from: index 0 is the first entry. */
  list(): readonly string[]
  current(): string
  /** false means the name is not a style this build carries. */
  set(name: string): boolean
  /** Forget the chosen style and follow the browser's light/dark preference. */
  auto?: () => string
  /** The token values in force right now, built-in table plus any overlay. */
  tokens?: () => Record<string, string>
  /** Overlay these values on the current theme. false means the page refused. */
  apply?: (tokens: Record<string, string>) => boolean
  /** Drop the overlay and return to the theme's own values. */
  reset?: () => boolean
}

/**
 * The page can play and stop a track. Like `HostStyle`, this is a port: the
 * shell resolves a file and hands over its URL, the page owns the sound.
 */
export interface HostAudio {
  /**
   * Start a track. `src` is a URL the shell read from the filesystem, such as
   * `fs/home/owner/music/x.mp3`, resolved against the page.
   * Resolves false when the page or the browser refused to start it.
   */
  play(src: string): Promise<boolean>
  /** Pause, keeping the position so a later mount resumes. */
  stop(): void
  /** 0 to 100. */
  volume(): number
  /** false means the level is out of range. */
  setVolume(level: number): boolean
}

export interface Download {
  filename: string
  href?: string
  text?: string
  mime?: string
}

export type Stage =
  | { kind: 'vim'; path: string | null; filename: string; text: string }
  | { kind: 'md'; title: string; text: string; base: string }
  | { kind: 'pdf'; title: string; url: string }
  | { kind: 'page'; title: string; page: PageModel }

/** Everything one command line returns. The view decides how to present each field. */
export interface CommandResult {
  code: number
  stdout?: string
  stderr?: string
  /** stdout is a page to read; a host may set it in a proportional face. */
  prose?: boolean
  clear?: boolean
  logout?: boolean
  exitPane?: boolean
  pager?: string
  downloads?: Download[]
  stage?: Stage
}

export interface ShellCtx {
  /** The effective identity. A setuid binary elevates this for one command. */
  user: User
  /** The identity that logged in. `passwd` and `sudo` read this, never `user`. */
  realUser: User
  cwd: string
  env: Record<string, string>
  aliases: Record<string, string>
  /** Bodies defined with name() { ... }. Kept in this pane only. */
  functions: Record<string, string>
  /** Positional arguments of the running function: $1, $2, ... */
  args: string[]
  history: string[]
  rt: Runtime
  host: Host
  columns: number
  closing: boolean
  line: string
  /** Run another line in this pane, with this context. Used by sudo and ssh. */
  reexec?: (line: string) => Promise<CommandResult>
  /**
   * The connection a `/dev/tcp` redirect opened for this one command, if any.
   * Set by the runner before `run` and cleared after, so a command never has to
   * know how the redirect was spelled.
   */
  wire?: Wire
}
