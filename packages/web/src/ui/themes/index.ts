import { THEMES, type ThemeName } from './names'
import { THEMES_DATA } from 'virtual:theme-data'
import { chromeOf, isDarkGround, resolve } from '@home/core/style/theme'

/**
 * The styles this build carries, and the rules for wearing one.
 *
 * The palette is data: each theme is a `.theme` file of token values, compiled
 * to CSS at build time by `vite/themes.ts`. This module never names a colour —
 * the browser chrome and the light/dark preference are derived from the theme's
 * own ground — so adding a style is a data change, not a code change.
 *
 * A theme may also be adjusted at run time: `applyTokens` overlays values as
 * inline custom properties on `<html>`, which is how `style set --bg #fafafa`
 * and `mount style some.theme` reach the screen without a rebuild.
 */
export { THEMES, type ThemeName }

/** Kept in step with the inline reader in index.html, which runs before first paint. */
const KEY = 'hp.theme'

const DARK = '(prefers-color-scheme: dark)'

const BY_NAME = new Map(THEMES_DATA.map((theme) => [theme.name, theme]))

/** Values laid over the current theme, by `style set` or a mounted file. */
let overrides: Record<string, string> = {}

/** What the browser paints around the page. A literal, because a meta tag cannot resolve var(). */
function chrome(name: ThemeName, tokens?: Record<string, string>): { color: string; scheme: 'light' | 'dark' } {
  const theme = BY_NAME.get(name)
  if (!theme) return { color: '#ffffff', scheme: 'light' }
  const paint = chromeOf(theme)
  if (!tokens) return paint
  const color = resolve(tokens, '--bg') ?? paint.color
  // A ground that moved across the light/dark line drags the chrome with it, so
  // a hand-darkened page does not keep a white scrollbar.
  return { color, scheme: isDarkGround(color) ? 'dark' : 'light' }
}

/** The values in force: the built theme, then whatever an overlay changed. */
export function themeTokens(name: ThemeName = currentTheme()): Record<string, string> {
  return { ...(BY_NAME.get(name)?.tokens ?? {}), ...overrides }
}

/** Whether an overlay is in force, so the shell can say so. */
export function hasOverrides(): boolean {
  return Object.keys(overrides).length > 0
}

/** Overlay token values on the current theme. false means nothing was applied. */
export function applyTokens(tokens: Record<string, string>): boolean {
  const root = document.documentElement
  const merged = { ...themeTokens(), ...tokens }
  const next: Record<string, string> = {}
  for (const [key, value] of Object.entries(tokens)) {
    root.style.setProperty(key, value)
    next[key] = value
  }
  overrides = { ...overrides, ...next }
  const paint = chrome(currentTheme(), merged)
  root.style.colorScheme = paint.scheme
  document.querySelector('meta[name="color-scheme"]')?.setAttribute('content', paint.scheme)
  document.querySelectorAll('meta[name="theme-color"]').forEach((meta) => {
    meta.setAttribute('content', paint.color)
  })
  return true
}

/** Drop the overlay, so the theme file's own values win again. */
export function resetTokens(): boolean {
  const root = document.documentElement
  for (const key of Object.keys(overrides)) root.style.removeProperty(key)
  overrides = {}
  applyTheme(currentTheme())
  return true
}

/** A name a URL or a shell line may carry, or null when it names no theme. */
export function asTheme(value: string | null | undefined): ThemeName | null {
  if (!value) return null
  return (THEMES as readonly string[]).includes(value) ? (value as ThemeName) : null
}

/** The theme the document is wearing right now. */
export function currentTheme(): ThemeName {
  return asTheme(document.documentElement.dataset.theme) ?? THEMES[0]
}

/** True when the reader's machine asks for a dark page. */
function prefersDark(): boolean {
  try {
    return matchMedia(DARK).matches
  } catch {
    return false
  }
}

/**
 * Which theme a given pair of facts asks for. Pure, so the rule can be read and
 * tested without a browser: a name the reader picked wins, otherwise the machine
 * decides between the first light theme and the first dark one.
 */
export function chooseTheme(stored: string | null, dark: boolean): ThemeName {
  const chosen = asTheme(stored)
  if (chosen) return chosen
  const wanted = dark ? 'dark' : 'light'
  return THEMES.find((name) => chrome(name).scheme === wanted) ?? THEMES[0]
}

/** The theme this browser last chose on purpose, or null when it still follows the machine. */
function stored(): string | null {
  try {
    return localStorage.getItem(KEY)
  } catch {
    return null
  }
}

/** Dress the page. CSS does the work; this only flips the attribute and the chrome. */
export function applyTheme(name: ThemeName): void {
  const root = document.documentElement
  root.dataset.theme = name
  const paint = chrome(name, hasOverrides() ? themeTokens(name) : undefined)
  root.style.colorScheme = paint.scheme
  document.querySelector('meta[name="color-scheme"]')?.setAttribute('content', paint.scheme)
  // Two theme-color tags ship for the pre-JS paint; both are kept in step here.
  document.querySelectorAll('meta[name="theme-color"]').forEach((meta) => {
    meta.setAttribute('content', paint.color)
  })
}

/** Switch and remember. Null means the name is not a theme. */
export function setTheme(name: string): ThemeName | null {
  const next = asTheme(name)
  if (!next) return null
  // A different theme is a different table: an overlay meant for the old one
  // would be a half-applied palette, so switching drops it.
  if (hasOverrides()) resetTokens()
  applyTheme(next)
  try {
    localStorage.setItem(KEY, next)
  } catch {
    /* private mode: the choice lasts for this page, which is better than nothing */
  }
  return next
}

/** Forget the choice, so the browser's own light/dark preference decides again. */
export function autoTheme(): ThemeName {
  try {
    localStorage.removeItem(KEY)
  } catch {}
  const next = chooseTheme(null, prefersDark())
  applyTheme(next)
  return next
}

/**
 * What to wear on load. `?style=` (or `?theme=`) is a preview and is not
 * remembered; otherwise the reader's last choice wins, and a reader who never
 * chose gets the style their machine asks for.
 */
export function initialTheme(): ThemeName {
  const query = new URLSearchParams(location.search)
  const preview = asTheme(query.get('style')) ?? asTheme(query.get('theme'))
  return preview ?? chooseTheme(stored(), prefersDark())
}

/**
 * Follow the machine while the reader has not chosen. Once they run `style`, the
 * stored name wins and this listener does nothing — which is the point of an
 * explicit choice.
 */
export function watchSystemTheme(): void {
  let media: MediaQueryList
  try {
    media = matchMedia(DARK)
  } catch {
    return
  }
  media.addEventListener('change', () => {
    if (asTheme(stored())) return
    applyTheme(chooseTheme(null, media.matches))
  })
}
