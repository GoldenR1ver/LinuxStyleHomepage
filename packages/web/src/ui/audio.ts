import { site } from '@home/core/config/site'
import type { HostAudio } from '@home/core/shell/context'

/**
 * The speaker device, in the page.
 *
 * One element for the whole document, because one page can only make one
 * noise: two panes mounting the same file must not start two playbacks.
 * Nothing loads until `mount speaker` runs, so arriving at the page is silent
 * and a visitor who never asks for music never pays for the bytes.
 *
 * The shell hands over a URL it read from the filesystem (`fs/...`), already
 * relative to the page; `new URL` resolves it against whatever path the site
 * is served from, which is how the same code works at `/` and at `/repo/`.
 */

/**
 * How long a mount waits for playback to begin. A cold cache has to fetch the
 * file first, and the shell cannot be interrupted mid-`await`, so a slow disk
 * would freeze the prompt. After this the mount reports success and the
 * playback continues in the background.
 */
const START_GRACE_MS = 2500

/** The configured level, clamped so a typo in site.ts cannot mute or blow ears. */
function configured(): number {
  const level = site.speakerVolume
  if (!Number.isFinite(level)) return 10
  return Math.min(100, Math.max(0, Math.round(level)))
}

let element: HTMLAudioElement | null = null
let level = configured()
let loaded: string | null = null

function node(): HTMLAudioElement {
  if (!element) {
    element = new Audio()
    // A background track loops; the reader mounted it to keep playing.
    element.loop = true
    element.preload = 'none'
    element.volume = level / 100
    // Hidden in the page rather than detached, so the element is inspectable
    // and the browser treats it as page media. It draws nothing.
    element.hidden = true
    document.body.append(element)
  }
  return element
}

export const audioHost: HostAudio = {
  async play(src: string) {
    const audio = node()
    const url = new URL(src, document.baseURI).href
    if (loaded !== url) {
      loaded = url
      audio.src = url
    }
    audio.volume = level / 100
    // Never rejects: a refused start is the same answer as a failed fetch.
    const started = audio.play().then(
      () => true,
      () => false,
    )
    let timer: number | undefined
    const grace = new Promise<boolean>((resolve) => {
      timer = window.setTimeout(() => resolve(true), START_GRACE_MS)
    })
    try {
      return await Promise.race([started, grace])
    } finally {
      if (timer !== undefined) window.clearTimeout(timer)
    }
  },

  stop() {
    // Keep `currentTime`, so remounting resumes instead of restarting.
    element?.pause()
  },

  volume() {
    return level
  },

  setVolume(next: number) {
    if (!Number.isFinite(next) || next < 0 || next > 100) return false
    level = Math.round(next)
    if (element) element.volume = level / 100
    return true
  },
}
