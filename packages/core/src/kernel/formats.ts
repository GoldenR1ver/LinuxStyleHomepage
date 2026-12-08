/**
 * What the build reads as text.
 *
 * One list, used by the browser's manifest builder (`vite/content.ts`) and by the
 * CLI's image loader. Two copies of this list once meant a file could be text in
 * one and binary in the other, which is the kind of drift a shared constant costs
 * nothing to prevent.
 *
 * An extension missing here is not an error: the file still ships, it is just
 * binary, and `cat` refuses it while `wget` downloads it.
 */
export const TEXT_EXTENSIONS: ReadonlySet<string> = new Set([
  '',
  '.md',
  '.txt',
  '.log',
  '.json',
  '.csv',
  '.html',
  '.yml',
  '.yaml',
  '.sh',
  // A translated page is a neighbour: /etc/landing.zh is the Chinese reading
  // of /etc/landing. The suffix is data, so `cat` and `vim` treat it as text.
  '.zh',
  // The easter-egg formats, which are plain text by design so that `cat`,
  // `vim` and `cp` work on them like on any other file.
  '.cow',
  '.fortune',
  // A figlet typeface: a header and one glyph per printable code point.
  '.flf',
])

/** Whether a name is one the build hands to `cat` as text. */
export function isTextFile(name: string): boolean {
  const cut = name.lastIndexOf('.')
  return TEXT_EXTENSIONS.has(cut < 0 ? '' : name.slice(cut).toLowerCase())
}
