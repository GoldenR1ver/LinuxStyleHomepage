/**
 * `tiv`: a picture, drawn in cells.
 *
 * A terminal has no pixels, so an image has to become characters. The classic
 * trick is the upper half block `▀`: it paints its own cell in the foreground
 * colour and the cell's lower half in the background, so two rows of pixels fit
 * in one row of text at half the vertical resolution. That is what tiv and viu
 * do, and it is what this does.
 *
 * The decoding is the browser's: draw the image into a canvas at the target
 * size, read the pixels back, and emit one `▀` per pair. Nothing is stored on
 * disk and nothing is uploaded; the canvas is discarded as soon as the text is
 * built.
 */

/** The block that carries two pixels in one cell. */
const HALF = '▀'

export async function imageText(src: string, cols: number, rows: number): Promise<string | null> {
  const url = new URL(src, document.baseURI).href
  const picture = new Image()
  picture.decoding = 'sync'
  picture.src = url
  try {
    await picture.decode()
  } catch {
    return null
  }
  if (!picture.naturalWidth || !picture.naturalHeight) return null

  // One cell is two pixel rows. Fit inside the box without stretching: the
  // shorter side decides the scale, so a portrait stays portrait.
  const cellRows = Math.max(1, Math.floor(rows)) * 2
  const width = Math.max(1, Math.floor(cols))
  const scale = Math.min(width / picture.naturalWidth, cellRows / picture.naturalHeight)
  const w = Math.max(1, Math.round(picture.naturalWidth * scale))
  const h = Math.max(2, Math.round(picture.naturalHeight * scale))

  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const context = canvas.getContext('2d', { willReadFrequently: true })
  if (!context) return null
  // A dark page behind a transparent PNG would otherwise be black-on-black.
  context.fillStyle = '#ffffff'
  context.fillRect(0, 0, w, h)
  context.drawImage(picture, 0, 0, w, h)

  let pixels: Uint8ClampedArray
  try {
    pixels = context.getImageData(0, 0, w, h).data
  } catch {
    // A remote image without CORS taints the canvas; there is nothing to read.
    return null
  }

  const at = (x: number, y: number) => {
    const i = (y * w + x) * 4
    return `rgb(${pixels[i] ?? 0} ${pixels[i + 1] ?? 0} ${pixels[i + 2] ?? 0})`
  }

  const lines: string[] = []
  for (let y = 0; y < h; y += 2) {
    let line = ''
    for (let x = 0; x < w; x++) {
      const top = at(x, y)
      // An odd height leaves the last row with nothing under it: use the same
      // colour twice so the cell is solid instead of a seam.
      const bottom = y + 1 < h ? at(x, y + 1) : top
      // One span per cell: `\x1b[38;2;…m\x1b[48;2;…m▀`, then reset at the end of
      // the line, which keeps the output short enough to print quickly.
      const [tr, tg, tb] = query(top)
      const [br, bg, bb] = query(bottom)
      line += `\x1b[38;2;${tr};${tg};${tb}m\x1b[48;2;${br};${bg};${bb}m${HALF}`
    }
    lines.push(`${line}\x1b[0m`)
  }
  return lines.join('\n')
}

/** Read the three numbers back out of "rgb(r g b)". */
function query(colour: string): [number, number, number] {
  const match = /rgb\((\d+) (\d+) (\d+)\)/.exec(colour)
  if (!match) return [0, 0, 0]
  return [Number(match[1]), Number(match[2]), Number(match[3])]
}
