/**
 * figlet: a font is a file, and a line of text is laid out from it.
 *
 * The format is the real one — `.flf`, as figlet(6) has shipped it since 1991 —
 * because a homemade format would be a private joke: nobody could take a font
 * from `/usr/share/figlet` on their own machine and drop it here. The header is
 *
 *   flf2a$ <height> <baseline> <maxLength> <oldLayout> <commentLines> ...
 *
 * where the character after `flf2a` is the *hardblank*: a space the font wants
 * kept. Every glyph is `height` lines, each ending with an endmark, and the last
 * line of a glyph ends with two. So a font with A-Z and a-z is a large text file
 * of exactly the kind this machine already distributes.
 */
export interface FigletFont {
  name: string
  height: number
  /** The character that means "this space is not smushable". */
  hardblank: string
  /** By code point, because a font may carry any of them. */
  glyphs: Map<number, string[]>
}

export class FontError extends Error {
  constructor(readonly name: string, readonly problem: string) {
    super(`${name}: ${problem}`)
    this.name = 'FontError'
  }
}

/**
 * Read a `.flf`.
 *
 * Lenient in one direction only: a glyph the file does not carry is absent from
 * the map rather than an error, because a font with only capitals is a valid
 * font. Strict about the header, because a wrong height turns every later line
 * into the wrong glyph, which is much harder to notice than a refusal.
 */
export function parseFont(name: string, text: string): FigletFont {
  const lines = text.replace(/\r\n/g, '\n').split('\n')
  const header = lines[0] ?? ''
  if (!header.startsWith('flf2a')) throw new FontError(name, 'missing the flf2a header')

  // The signature is `flf2a` + the hardblank, so the field list starts with the
  // hardblank: height, baseline, maxLength, oldLayout, commentLines, ...
  // Reading commentLines off by one shifts every glyph, which is why this is
  // spelled out rather than counted inline.
  const fields = header.slice(5).trim().split(/\s+/)
  const hardblank = fields[0]?.[0] ?? '$'
  const height = Number(fields[1])
  const commentLines = Number(fields[5] ?? '0')
  if (!Number.isInteger(height) || height < 1 || height > 64) {
    throw new FontError(name, `height "${fields[1] ?? ''}" is not a number of rows`)
  }
  if (!Number.isInteger(commentLines) || commentLines < 0 || commentLines > 1000) {
    throw new FontError(name, `commentLines "${fields[5] ?? ''}" is not a count`)
  }

  const glyphs = new Map<number, string[]>()
  let at = 1 + commentLines
  // Signatures with the hardblank attached: `flf2a$` means the field list starts
  // one column later than a bare `flf2a`. Both spellings exist in the wild.
  for (let code = 32; code < 127 && at < lines.length; code++) {
    const rows: string[] = []
    let endmark = ''
    for (let row = 0; row < height; row++) {
      const raw = lines[at++] ?? ''
      if (!endmark) endmark = raw.slice(-1)
      if (!raw) {
        rows.push('')
        continue
      }
      // The last line of a glyph closes with a doubled endmark, and the endmark
      // is whatever the font chose, not necessarily `$`.
      const body = row === height - 1 && endmark && raw.endsWith(endmark) ? raw.slice(0, -1) : raw
      rows.push(endmark && body.endsWith(endmark) ? body.slice(0, -1) : body)
    }
    if (rows.some((row) => row.length)) {
      glyphs.set(code, rows.map((row) => row.replaceAll(hardblank, ' ')))
    }
  }
  return { name, height, hardblank, glyphs }
}

export interface FigletOptions {
  /** Wrap when a laid-out line would be wider than this many cells. */
  width?: number
  /** left (default), center, right. */
  justify?: 'left' | 'center' | 'right'
  /** Overlap blank columns between glyphs, the way figlet's default layout does. */
  kern?: boolean
}

/** A glyph for this code point: itself, its uppercase, or a blank of one column. */
function glyphFor(font: FigletFont, code: number): string[] {
  const found = font.glyphs.get(code)
  if (found) return found
  const upper = font.glyphs.get(String.fromCodePoint(code).toUpperCase().codePointAt(0) ?? code)
  if (upper) return upper
  const space = font.glyphs.get(32)
  return space ?? Array.from({ length: font.height }, () => '')
}

/**
 * How far two rows may overlap without a stroke landing on a stroke.
 *
 * This is figlet's "kerning" layout, not its smushing one: blank columns are
 * allowed to coincide, drawn columns never are. Smushing would need the font's
 * layout bits and every rule that goes with them, and the difference is a column
 * or two on a few letters.
 */
function overlap(left: string, right: string): number {
  const room = Math.min(left.length, right.length)
  for (let k = room; k > 0; k--) {
    let clean = true
    for (let i = 0; i < k; i++) {
      const a = left[left.length - k + i] ?? ' '
      const b = right[i] ?? ' '
      if (a !== ' ' && b !== ' ') {
        clean = false
        break
      }
    }
    if (clean) return k
  }
  return 0
}

/** Put one glyph on the current rows, overlapping blank columns when kerning allows. */
function place(rows: string[], glyph: string[], kern: boolean): string[] {
  const glyphW = Math.max(0, ...glyph.map((row) => row.length))
  const right = glyph.map((row) => row.padEnd(glyphW))
  if (!rows.length) return right

  // Every row of a laid-out line is the same width, so "the last k columns" is a
  // column. Making them uniform here is what keeps a glyph from eating the tail
  // of a shorter row above it.
  const leftW = Math.max(0, ...rows.map((row) => row.length))
  const left = rows.map((row) => row.padEnd(leftW))

  let k = 0
  if (kern) {
    k = Infinity
    for (let index = 0; index < right.length; index++) {
      k = Math.min(k, overlap(left[index] ?? '', right[index] ?? ''))
    }
    if (!Number.isFinite(k)) k = 0
  }
  return left.map((row, index) => row + (right[index] ?? '').slice(k))
}

/** Lay one input line out into rows, without wrapping. */
function layoutLine(font: FigletFont, line: string, kern: boolean): string[] {
  let rows: string[] = []
  for (const char of line) {
    rows = place(rows, glyphFor(font, char.codePointAt(0) ?? 32), kern)
  }
  return rows.length ? rows : Array.from({ length: font.height }, () => '')
}

function pad(text: string, width: number, justify: 'left' | 'center' | 'right'): string {
  const gap = Math.max(0, width - text.length)
  if (justify === 'right') return ' '.repeat(gap) + text
  if (justify === 'center') {
    const left = Math.floor(gap / 2)
    return ' '.repeat(left) + text
  }
  return text
}

/**
 * Render text. Each line of input becomes `font.height` rows of output; a line
 * that would run past `width` is broken after a space, so a long sentence wraps
 * into blocks instead of running off the pane.
 */
export function figlet(font: FigletFont, text: string, options: FigletOptions = {}): string[] {
  const width = Math.max(1, options.width ?? 0)
  const justify = options.justify ?? 'left'
  const kern = options.kern ?? true
  const out: string[] = []

  for (const source of text.split('\n')) {
    // Break into words first, so a wrap happens between words and never inside one.
    const words = source.split(/(\s+)/).filter((part) => part.length)
    let pending: string[] = []
    let pendingWidth = 0
    const flush = () => {
      const block = pending.length ? pending : layoutLine(font, '', kern)
      const widest = Math.max(0, ...block.map((row) => row.length))
      // Justify inside the width that was asked for, not inside the block: a
      // centred block in a wide pane is what -c is for.
      const target = Math.max(widest, width || widest)
      for (const row of block) out.push(pad(row, target, justify).trimEnd())
      pending = []
      pendingWidth = 0
    }

    if (!source.trim()) {
      for (let row = 0; row < font.height; row++) out.push('')
      continue
    }

    for (const word of words) {
      const candidate = layoutLine(font, word, kern)
      const candidateWidth = Math.max(0, ...candidate.map((row) => row.length))
      const joinedRows = pending.length ? place(pending, candidate, kern) : candidate
      const joinedWidth = Math.max(0, ...joinedRows.map((row) => row.length))
      if (width && pending.length && joinedWidth > width) {
        flush()
        pending = candidate
        pendingWidth = candidateWidth
        continue
      }
      pending = joinedRows
      pendingWidth = joinedWidth
    }
    void pendingWidth
    flush()
  }
  return out
}
