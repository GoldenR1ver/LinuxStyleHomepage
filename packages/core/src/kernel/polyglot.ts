/**
 * A file that is two things: a picture, and a script.
 *
 * A JPEG decoder stops at the end-of-image marker and ignores everything after
 * it. A shell, given the same bytes, reads the trailer. That is the whole trick
 * behind a polyglot: one file, two readers, no contradiction. It is how a
 * picture can be `tiv`-ed and also executed.
 *
 * This machine can only do it because a script is text and an image is not: the
 * trailer is found here, at build time, and carried beside the picture in the
 * manifest. The bytes on disk are never altered by the browser, and `wget` hands
 * out the file exactly as it shipped — trailer and all.
 */
export type ImageKind = 'jpeg' | 'png' | 'gif' | 'none'

/** The bytes a decodable image occupies, or 0 when the header is not one we know. */
export function imageBody(bytes: Uint8Array): { kind: ImageKind; end: number } {
  if (bytes.length < 4) return { kind: 'none', end: 0 }

  // JPEG: FFD8 opens the file, FFD9 closes the image. A second FFD8 after that
  // is a thumbnail inside a later segment, not a new file, so the *last* FFD9
  // is the honest end of the picture.
  if (bytes[0] === 0xff && bytes[1] === 0xd8) {
    for (let i = bytes.length - 2; i > 1; i--) {
      if (bytes[i] === 0xff && bytes[i + 1] === 0xd9) return { kind: 'jpeg', end: i + 2 }
    }
    return { kind: 'jpeg', end: bytes.length }
  }

  // PNG: ends with the IEND chunk, which is length 0, type IEND, CRC.
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    for (let i = bytes.length - 8; i > 3; i--) {
      if (
        bytes[i] === 0x49 &&
        bytes[i + 1] === 0x45 &&
        bytes[i + 2] === 0x4e &&
        bytes[i + 3] === 0x44
      ) {
        return { kind: 'png', end: Math.min(bytes.length, i + 8) }
      }
    }
    return { kind: 'png', end: bytes.length }
  }

  // GIF: one 0x3B trailer byte.
  if (bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46) {
    for (let i = bytes.length - 1; i > 2; i--) {
      if (bytes[i] === 0x3b) return { kind: 'gif', end: i + 1 }
    }
    return { kind: 'gif', end: bytes.length }
  }

  return { kind: 'none', end: 0 }
}

/**
 * The script a picture carries, or null.
 *
 * The trailer starts at a `#!` line after the image body, so the picture stays
 * valid byte for byte and the script is ordinary text. A file with no trailer,
 * or a trailer without a shebang, has no script: a comment after an image is
 * just bytes, and guessing would be worse than missing it.
 */
export function polyglotScript(bytes: Uint8Array): string | null {
  const body = imageBody(bytes)
  if (body.kind === 'none' || body.end >= bytes.length) return null
  const tail = new TextDecoder().decode(bytes.subarray(body.end))
  const at = tail.indexOf('#!')
  if (at < 0) return null
  const script = tail.slice(at).replace(/\r\n/g, '\n')
  return script.trimEnd() ? `${script.trimEnd()}\n` : null
}

/** Whether a byte array looks like text with no image body at all. */
export function isImage(bytes: Uint8Array): boolean {
  return imageBody(bytes).kind !== 'none'
}
