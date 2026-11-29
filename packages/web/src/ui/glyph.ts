/**
 * Splitting text into plain runs and emoji runs.
 *
 * A colour emoji is drawn from another font and its advance is not the two
 * cells the column padder reserved, so the renderer has to put each one in its
 * own span and scale it. This module is the pure half of that: no DOM, so the
 * one thing that must never happen — losing text — can be tested.
 */
export interface GlyphRun {
  text: string
  /** One emoji plus any variation selector, skin tone or joiner that belongs to it. */
  glyph: boolean
}

/**
 * One emoji, with the modifiers that belong to it: U+FE0E/U+FE0F variation,
 * U+1F3FB..U+1F3FF skin tones, and U+200D joiners chaining further emoji.
 */
const GLYPH =
  /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}][\u{FE0E}\u{FE0F}\u{200D}\u{1F3FB}-\u{1F3FF}\u{1F000}-\u{1FAFF}]*/gu

/**
 * The runs of `value`, in order. `runs.map(r => r.text).join('')` is always
 * `value`: text is never dropped, which is the failure this function exists to
 * make impossible.
 */
export function glyphRuns(value: string): GlyphRun[] {
  const runs: GlyphRun[] = []
  let last = 0
  for (const match of value.matchAll(GLYPH)) {
    const at = match.index ?? 0
    if (at > last) runs.push({ text: value.slice(last, at), glyph: false })
    runs.push({ text: match[0], glyph: true })
    last = at + match[0].length
  }
  // The tail, and the whole string when there was no emoji at all. This is the
  // ordinary case: most output is text.
  if (last < value.length) runs.push({ text: value.slice(last), glyph: false })
  return runs
}
