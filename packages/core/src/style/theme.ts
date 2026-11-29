/**
 * A style as data.
 *
 * The page keeps one skeleton (`app.css`) that reads about fifty custom
 * properties. A theme supplies the values for those names and nothing else: no
 * selectors, no rules, no CSS of its own. That split is what turns a style into
 * a value table rather than a stylesheet, and it is what lets the same table be
 * compiled to CSS at build time (`vite/themes.ts`) and mounted from the
 * filesystem at run time (`mount style file.theme`).
 *
 * The vocabulary below is the schema. A token outside it is a typo, not an
 * extension, and the parser refuses it; that is the whole point of naming the
 * surface once. A value must also fit its kind, and no value may carry `url(`,
 * `@`, `;`, `{` or `}`: a theme file is untrusted input, and a background image
 * would be a request the reader never made.
 */
export type TokenKind = 'color' | 'length' | 'font'

/**
 * Every name `app.css` reads, and the kind of value it accepts. Adding a token
 * here is how a new knob becomes expressible by a theme; leaving it out keeps
 * the surface small enough to review.
 */
export const TOKENS: Readonly<Record<string, TokenKind>> = {
  // Grounds and ink.
  '--bg': 'color',
  '--fg': 'color',
  '--ink-soft': 'color',
  '--dim': 'color',
  '--rule': 'color',
  '--line': 'color',
  '--surface': 'color',
  '--status': 'color',
  '--pdf-paper': 'color',

  // One signal, one highlight.
  '--accent': 'color',
  '--active': 'color',
  '--link': 'color',
  '--block': 'color',

  // ANSI fills: the saturated value, only ever a ground or a mark.
  '--fill-black': 'color',
  '--fill-white': 'color',
  '--fill-red': 'color',
  '--fill-green': 'color',
  '--fill-yellow': 'color',
  '--fill-blue': 'color',
  '--fill-orange': 'color',
  '--fill-cyan': 'color',
  '--fill-purple': 'color',

  // ANSI inks: the same hue, readable as text on this ground.
  '--ink-black': 'color',
  '--ink-white': 'color',
  '--ink-red': 'color',
  '--ink-green': 'color',
  '--ink-yellow': 'color',
  '--ink-orange': 'color',
  '--ink-cyan': 'color',
  '--ink-purple': 'color',
  '--ink-brown': 'color',

  // Ink that must read on a colour field.
  '--on-fill-dark': 'color',
  '--on-fill-light': 'color',

  // Decoration a theme may paint with.
  '--weave-warp': 'color',
  '--weave-weft': 'color',
  '--chip': 'color',
  '--chip-ink': 'color',
  '--band': 'color',
  '--band-a': 'color',
  '--band-b': 'color',
  '--plate-shadow': 'color',
  '--link-line': 'color',

  // Metrics. A theme may change the rhythm without restating the skeleton.
  '--woven-gap': 'length',
  '--cmd-gap': 'length',
  '--rule-w': 'length',
  '--rule-gap': 'length',
  '--col-inset': 'length',
  '--portrait-w': 'length',

  // The three faces. A theme may replace a stack, not the display/body/mono split.
  '--font-display': 'font',
  '--font-body': 'font',
  '--font-mono': 'font',
}

export type ThemeScheme = 'light' | 'dark'

export interface Theme {
  name: string
  /** Resolved: the header may omit it, in which case the ground decides. */
  scheme: ThemeScheme
  /** In file order, so a generated block reads like the file it came from. */
  tokens: Record<string, string>
}

/** A bad line, with the file and line so a typo is one message away from its fix. */
export class ThemeError extends Error {
  constructor(
    readonly theme: string,
    readonly line: number,
    readonly problem: string,
  ) {
    super(line > 0 ? `${theme}.theme:${line}: ${problem}` : `${theme}.theme: ${problem}`)
    this.name = 'ThemeError'
  }
}

/** Nothing a value may carry: a fetch, an escape, or a way out of the declaration. */
const FORBIDDEN = /url\s*\(|expression\s*\(|@|;|\{|\}|\/\/|\\/i

const COLOUR = /^#[0-9a-f]{3,8}$/i
const COLOUR_FN = /^(?:rgb|rgba|hsl|hsla)\(\s*[0-9a-z%.,\s/+-]+\)$/i
const ALIAS = /^var\(\s*(--[a-z0-9-]+)\s*\)$/
const LENGTH = /^-?[0-9]*\.?[0-9]+(?:px|em|rem|ex|ch|vw|vh|vmin|vmax|%|pt)$/i
/** One arithmetic function, e.g. `max(16px, calc((100% - 780px) / 2))`. */
const LENGTH_FN = /^(?:calc|min|max|clamp)\([0-9a-z%.(),+\-*/\s]+\)$/i
const FONT = /^[a-z0-9 \-,"'._]+$/i

/**
 * Read a `.theme` file.
 *
 * Blank lines and lines starting with `#` are comments. A trailing comment must
 * be ` # …` with a space on both sides, because `#` also opens a colour; that
 * one rule is what lets `--bg: #fff` and `--bg: #191815  # charcoal` both work.
 * `scheme:` is the only key that is not a token; every other line is
 * `--token: value`.
 */
export function parseTheme(name: string, text: string): Theme {
  const tokens: Record<string, string> = {}
  let scheme: ThemeScheme | null = null

  text.split(/\r?\n/).forEach((raw, index) => {
    const line = index + 1
    const trimmed = raw.trim()
    if (!trimmed || trimmed.startsWith('#')) return
    const row = trimmed.replace(/\s+#\s.*$/, '').trim()
    if (!row) return

    const colon = row.indexOf(':')
    if (colon <= 0) throw new ThemeError(name, line, 'expected "--token: value" or "scheme: light|dark"')
    const key = row.slice(0, colon).trim()
    const value = row.slice(colon + 1).trim()

    if (key === 'scheme') {
      if (value !== 'light' && value !== 'dark') throw new ThemeError(name, line, 'scheme must be light or dark')
      scheme = value
      return
    }
    if (!key.startsWith('--')) throw new ThemeError(name, line, `unknown key "${key}"; a token starts with --`)

    const kind = TOKENS[key]
    if (!kind) throw new ThemeError(name, line, `${key} is not a token this page reads`)
    if (!value) throw new ThemeError(name, line, `${key} has no value`)
    if (key in tokens) throw new ThemeError(name, line, `${key} is declared twice`)
    if (FORBIDDEN.test(value)) {
      throw new ThemeError(name, line, `${key}: a value may not contain url(), @, ;, { }, // or a backslash`)
    }
    if (!fits(kind, value)) throw new ThemeError(name, line, `${key} is not a ${kind}: ${value}`)
    tokens[key] = value
  })

  // The browser chrome and the light/dark preference both come from the ground,
  // so a theme without one cannot be rendered honestly.
  if (!tokens['--bg']) throw new ThemeError(name, 0, '--bg is required: the chrome colour and scheme derive from it')

  return { name, scheme: scheme ?? (isDark(resolve(tokens, '--bg') ?? '#ffffff') ? 'dark' : 'light'), tokens }
}

function fits(kind: TokenKind, value: string): boolean {
  if (kind === 'color') {
    if (value === 'transparent' || value === 'currentColor') return true
    if (COLOUR.test(value) || COLOUR_FN.test(value)) return true
    // An alias must point at a token the page knows, so a typo is still caught.
    const alias = ALIAS.exec(value)
    return alias ? alias[1] !== undefined && alias[1] in TOKENS : false
  }
  if (kind === 'length') return value === '0' || LENGTH.test(value) || LENGTH_FN.test(value)
  return FONT.test(value) && /[a-z]/i.test(value)
}

/** Follow `var(--x)` chains to a literal, or null on a cycle. */
export function resolve(tokens: Record<string, string>, name: string, seen = new Set<string>()): string | null {
  if (seen.has(name)) return null
  seen.add(name)
  const value = tokens[name]
  if (value === undefined) return null
  const alias = ALIAS.exec(value)
  return alias && alias[1] !== undefined ? resolve(tokens, alias[1], seen) : value
}

/** What the browser paints around the page: the ground, and light or dark. */
export function chromeOf(theme: Theme): { color: string; scheme: ThemeScheme } {
  return { color: resolve(theme.tokens, '--bg') ?? '#ffffff', scheme: theme.scheme }
}

/**
 * Validate one token pair on its own, so `style set --bg #fafafa` is checked by
 * the same rules as a `.theme` file. Returns a problem, or null when the pair is
 * acceptable. `known` narrows the alias check to tokens this build carries.
 */
export function checkToken(key: string, value: string, known: readonly string[] = []): string | null {
  const kind = TOKENS[key]
  if (!kind) return `${key} is not a token this page reads`
  if (!value) return `${key} has no value`
  if (FORBIDDEN.test(value)) return `${key}: a value may not contain url(), @, ;, { }, // or a backslash`
  const alias = ALIAS.exec(value)
  if (alias) {
    const target = alias[1] ?? ''
    if (!(target in TOKENS) && !known.includes(target)) return `${key}: ${target} is not a token either`
    return null
  }
  return fits(kind, value) ? null : `${key} is not a ${kind}: ${value}`
}

/** Every token this page reads, for `style dump` and for tab completion. */
export function tokenNames(): string[] {
  return Object.keys(TOKENS).sort()
}

/** Luminance of a hex ground; anything else is treated as light. */
export function isDarkGround(value: string): boolean {
  return isDark(value)
}

function isDark(value: string): boolean {
  const match = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(value)
  if (!match?.[1]) return false
  const hex = match[1]
  const full = hex.length === 3 ? [...hex].map((ch) => ch + ch).join('') : hex
  const channel = (from: number) => {
    const byte = Number.parseInt(full.slice(from, from + 2), 16) / 255
    return byte <= 0.03928 ? byte / 12.92 : ((byte + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * channel(0) + 0.7152 * channel(2) + 0.0722 * channel(4) < 0.45
}

/**
 * The stylesheet a theme compiles to. `bare` also paints a page with no
 * `data-theme` attribute, which is how the default style covers first paint
 * before any script has run.
 */
export function themeCss(theme: Theme, bare = false): string {
  const selector = bare ? `:root,\n:root[data-theme="${theme.name}"]` : `:root[data-theme="${theme.name}"]`
  const rows = Object.entries(theme.tokens).map(([key, value]) => `  ${key}: ${value};`)
  return `${selector} {\n  color-scheme: ${theme.scheme};\n${rows.join('\n')}\n}\n`
}
