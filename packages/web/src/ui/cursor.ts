/**
 * The Editorial pointer, borrowed from the published style stage: a serif
 * headline behaves like set type on paper a hand pushes aside, while a trail of
 * ink dots follows the cursor and dries behind it.
 *
 * The numbers are the stage's, not guesses: a 110px field, a 52px maximum push,
 * a 0.18 shrink with a 0.2 per-frame ease, and a 7px dot every 28px of travel
 * that fades for 900ms before it is removed. The effect is a pointer flourish,
 * so it is installed only on a fine pointer and only when motion is welcome.
 */

/** The distance at which a letter starts to step aside. */
export const REPEL_RADIUS = 110
/** The furthest a letter is pushed, at the centre of the field. */
export const REPEL_STRENGTH = 52
/** How much the letter shrinks at full push. */
export const REPEL_SHRINK = 0.18
/** The share of the remaining distance closed on each frame. */
export const REPEL_EASE = 0.2

const DOT_GAP = 28
const DOT_LIFE = 960
const DOT_LIMIT = 96

export interface RepelVector {
  x: number
  y: number
  scale: number
}

/**
 * The displacement a letter takes from a pointer. The vector points from the
 * pointer back to the letter, so the type moves away from the hand, and the
 * force falls to zero at the edge of the field instead of snapping.
 */
export function repelVector(pointerX: number, pointerY: number, centerX: number, centerY: number): RepelVector {
  const dx = centerX - pointerX
  const dy = centerY - pointerY
  const distance = Math.hypot(dx, dy)
  if (distance >= REPEL_RADIUS || distance < 0.01) return { x: 0, y: 0, scale: 1 }
  const force = 1 - distance / REPEL_RADIUS
  const push = REPEL_STRENGTH * force
  return {
    x: (dx / distance) * push,
    y: (dy / distance) * push,
    scale: 1 - REPEL_SHRINK * force,
  }
}

interface Pointer {
  x: number
  y: number
  inside: boolean
}

interface Letter {
  el: HTMLElement
  /** Where the glyph sits untouched, in viewport coordinates. */
  cx: number
  cy: number
  /** The animated state. */
  x: number
  y: number
  scale: number
  /** What was last written, so a settled page writes no styles at all. */
  paintedX: number
  paintedY: number
  paintedScale: number
  paintedBlur: number
}

/**
 * Install the trail and the letter field over a small root (the login pane).
 * Returns a disposer; after login the terminal keeps the same page and the
 * flourish would otherwise follow the reader into the shell.
 */
export function installLandingCursor(root: HTMLElement): () => void {
  let disposed = false
  try {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return () => {}
    if (!window.matchMedia('(pointer: fine)').matches) return () => {}
  } catch {
    return () => {}
  }

  const layer = document.createElement('div')
  layer.className = 'ink-trail'
  layer.setAttribute('aria-hidden', 'true')
  document.body.append(layer)

  const pointer: Pointer = { x: 0, y: 0, inside: false }
  const lastDot = { x: Number.NaN, y: Number.NaN }
  const letters: Letter[] = []
  const dotTimers = new Set<number>()
  let splitTimer = 0
  let measureFrame = 0
  let frame = 0
  let observer: MutationObserver | null = null
  let hero: HTMLElement | null = null

  const scheduleMeasure = () => {
    if (disposed || measureFrame) return
    measureFrame = window.requestAnimationFrame(() => {
      measureFrame = 0
      measure()
    })
  }

  const measure = () => {
    if (disposed || !letters.length) return
    // A transformed glyph keeps its centre, so the current offset is all that
    // has to be removed to recover the resting position.
    for (const letter of letters) {
      const rect = letter.el.getBoundingClientRect()
      letter.cx = rect.left + rect.width / 2 - letter.x
      letter.cy = rect.top + rect.height / 2 - letter.y
    }
  }

  const addTrailDot = (x: number, y: number) => {
    const dot = document.createElement('span')
    dot.className = 'ink-dot'
    dot.style.left = `${x}px`
    dot.style.top = `${y}px`
    layer.append(dot)
    if (layer.childElementCount > DOT_LIMIT) layer.firstElementChild?.remove()
    window.requestAnimationFrame(() => {
      if (!disposed) dot.classList.add('drying')
    })
    const timer = window.setTimeout(() => {
      dotTimers.delete(timer)
      dot.remove()
    }, DOT_LIFE)
    dotTimers.add(timer)
  }

  const onPointerMove = (event: PointerEvent) => {
    pointer.x = event.clientX
    pointer.y = event.clientY
    pointer.inside = true
    if (event.pointerType === 'touch') return
    const distance = Math.hypot(event.clientX - lastDot.x, event.clientY - lastDot.y)
    if (distance <= DOT_GAP) return
    lastDot.x = event.clientX
    lastDot.y = event.clientY
    addTrailDot(event.clientX, event.clientY)
  }

  const onPointerOut = (event: PointerEvent) => {
    if (!event.relatedTarget) pointer.inside = false
  }

  const onLeave = () => {
    pointer.inside = false
  }

  const splitHero = (line: HTMLElement) => {
    const text = line.textContent ?? ''
    if (!text.trim()) return

    // Keep the original nodes, including any colour runs, under one wrapper.
    // The copy carries the words for assistive tech; the wrapper is visual.
    const wrapper = document.createElement('span')
    wrapper.className = 'hero-letters'
    wrapper.setAttribute('aria-hidden', 'true')
    while (line.firstChild) wrapper.append(line.firstChild)
    const spoken = document.createElement('span')
    spoken.className = 'sr-only'
    spoken.textContent = text
    line.append(wrapper, spoken)

    const glyphs: HTMLElement[] = []
    letterize(wrapper, glyphs)
    line.dataset.cursorReady = '1'
    observer?.disconnect()

    for (const el of glyphs) {
      letters.push({ el, cx: 0, cy: 0, x: 0, y: 0, scale: 1, paintedX: 0, paintedY: 0, paintedScale: 1, paintedBlur: 0 })
    }
    measure()
    window.setTimeout(measure, 120)
    document.fonts?.ready.then(measure).catch(() => {})
  }

  const findHero = () => {
    if (disposed) return
    const next = root.querySelector<HTMLElement>('.ln.hero')
    if (!next || next.dataset.cursorReady === '1') return
    if (next !== hero) {
      hero = next
      scheduleSplit()
      return
    }
    scheduleSplit()
  }

  const scheduleSplit = () => {
    if (disposed) return
    window.clearTimeout(splitTimer)
    splitTimer = window.setTimeout(() => {
      splitTimer = 0
      const line = hero
      if (line && line.isConnected && !line.dataset.cursorReady) splitHero(line)
    }, 320)
  }

  /**
   * The headline is typed into one text node; splitting it mid-reveal would
   * lose the rest of the word, so the observer waits for the node to go quiet
   * and only watches the hero line, not the introduction below it.
   */
  observer = new MutationObserver((records) => {
    if (disposed) return
    const line = root.querySelector<HTMLElement>('.ln.hero')
    if (!line || line.dataset.cursorReady === '1') return
    if (line !== hero) {
      hero = line
      scheduleSplit()
      return
    }
    if (records.some((record) => record.target === line || line.contains(record.target))) scheduleSplit()
  })
  observer.observe(root, { childList: true, subtree: true, characterData: true })

  // A login page may reuse the view, so look for a hero that is already there.
  findHero()

  const tick = () => {
    if (disposed) return
    frame = window.requestAnimationFrame(tick)
    for (const letter of letters) {
      let targetX = 0
      let targetY = 0
      let targetScale = 1
      if (pointer.inside) {
        const vector = repelVector(pointer.x, pointer.y, letter.cx, letter.cy)
        targetX = vector.x
        targetY = vector.y
        targetScale = vector.scale
      }
      letter.x += (targetX - letter.x) * REPEL_EASE
      letter.y += (targetY - letter.y) * REPEL_EASE
      letter.scale += (targetScale - letter.scale) * REPEL_EASE
      // Settle exactly, so the glyph is never left with a fraction of a pixel.
      if (Math.abs(targetX - letter.x) < 0.01) letter.x = targetX
      if (Math.abs(targetY - letter.y) < 0.01) letter.y = targetY
      if (Math.abs(targetScale - letter.scale) < 0.0005) letter.scale = targetScale

      const blur = Math.max(0, (1 - letter.scale) * 24)
      if (
        Math.abs(letter.x - letter.paintedX) < 0.005 &&
        Math.abs(letter.y - letter.paintedY) < 0.005 &&
        Math.abs(letter.scale - letter.paintedScale) < 0.0005 &&
        Math.abs(blur - letter.paintedBlur) < 0.01
      ) {
        continue
      }
      letter.paintedX = letter.x
      letter.paintedY = letter.y
      letter.paintedScale = letter.scale
      letter.paintedBlur = blur
      letter.el.style.transform = `translate3d(${letter.x.toFixed(2)}px, ${letter.y.toFixed(2)}px, 0) scale(${letter.scale.toFixed(3)})`
      letter.el.style.filter = blur > 0.01 ? `blur(${blur.toFixed(2)}px)` : ''
    }
  }
  frame = window.requestAnimationFrame(tick)

  window.addEventListener('pointermove', onPointerMove, { passive: true })
  document.addEventListener('pointerout', onPointerOut, true)
  window.addEventListener('blur', onLeave)
  window.addEventListener('resize', scheduleMeasure)
  root.addEventListener('scroll', scheduleMeasure, { capture: true, passive: true })

  return () => {
    if (disposed) return
    disposed = true
    observer?.disconnect()
    observer = null
    window.clearTimeout(splitTimer)
    window.cancelAnimationFrame(measureFrame)
    window.cancelAnimationFrame(frame)
    window.removeEventListener('pointermove', onPointerMove)
    document.removeEventListener('pointerout', onPointerOut, true)
    window.removeEventListener('blur', onLeave)
    window.removeEventListener('resize', scheduleMeasure)
    root.removeEventListener('scroll', scheduleMeasure, { capture: true })
    for (const timer of dotTimers) window.clearTimeout(timer)
    dotTimers.clear()
    layer.remove()
    for (const letter of letters) {
      letter.el.style.transform = ''
      letter.el.style.filter = ''
    }
  }
}

/** Replace each visible character with a span the field can move. */
function letterize(node: Node, out: HTMLElement[]) {
  for (const child of Array.from(node.childNodes)) {
    if (child.nodeType === Node.TEXT_NODE) {
      const text = child.textContent ?? ''
      const fragment = document.createDocumentFragment()
      for (const char of Array.from(text)) {
        if (/\s/u.test(char)) {
          fragment.append(document.createTextNode(char))
          continue
        }
        const glyph = document.createElement('span')
        glyph.className = 'repel-letter'
        glyph.textContent = char
        fragment.append(glyph)
        out.push(glyph)
      }
      child.replaceWith(fragment)
      continue
    }
    if (child.nodeType === Node.ELEMENT_NODE) letterize(child, out)
  }
}
