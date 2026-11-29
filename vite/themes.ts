import fs from 'node:fs'
import path from 'node:path'
import type { Plugin } from 'vite'
import { parseTheme, themeCss, type Theme } from '../packages/core/src/style/theme'
import { THEMES } from '../packages/web/src/ui/themes/names'

/** The value tables and the stylesheet they compile to, as two virtual modules. */
const DATA = 'virtual:theme-data'
const CSS = 'virtual:theme.css'
const RESOLVED_DATA = `\0${DATA}`
const RESOLVED_CSS = `\0${CSS}`

/**
 * Compile `*.theme` into the stylesheet the page already loads.
 *
 * Why a build step at all: `index.html` sets `data-theme` before the first
 * paint so a page never flashes light and then swaps to dark. That means the
 * colours must be in a stylesheet, not applied by a script after mount. The
 * `.theme` files stay the single source of truth — this plugin is the one place
 * that turns values into CSS, and `format.ts` is the one place that validates
 * them, so the browser and the build cannot disagree.
 *
 * A theme with rules of its own (the band, the weave) keeps a `.css` beside it;
 * this plugin only supplies the values, and the glob in main.ts supplies the
 * rest.
 */
export function themePlugin(dir = 'packages/web/src/ui/themes'): Plugin {
  const root = path.resolve(dir)
  let cache: { themes: Theme[]; css: string } | null = null

  const build = () => {
    if (cache) return cache
    const found = fs
      .readdirSync(root)
      .filter((name) => name.endsWith('.theme'))
      .map((name) => name.slice(0, -'.theme'.length))

    const missing = THEMES.filter((name) => !found.includes(name))
    if (missing.length) {
      throw new Error(`theme: ${missing.join(', ')} listed in names.ts but has no .theme file`)
    }
    const extra = found.filter((name) => !(THEMES as readonly string[]).includes(name))
    if (extra.length) {
      throw new Error(`theme: ${extra.join(', ')}.theme is not listed in names.ts, so nothing would read it`)
    }

    // Order is the list's, not the filesystem's: `style 0` must not move.
    const themes = THEMES.map((name) => parseTheme(name, fs.readFileSync(path.join(root, `${name}.theme`), 'utf8')))
    // Only the first also paints a page with no attribute, which is the state
    // index.html leaves when it cannot read a preference.
    const css = themes.map((theme, index) => themeCss(theme, index === 0)).join('\n')
    cache = { themes, css }
    return cache
  }

  return {
    name: 'theme-data',
    resolveId(id) {
      if (id === DATA) return RESOLVED_DATA
      if (id === CSS) return RESOLVED_CSS
      return null
    },
    load(id) {
      if (id === RESOLVED_DATA) return `export const THEMES_DATA = ${JSON.stringify(build().themes)}`
      if (id === RESOLVED_CSS) return build().css
      return null
    },
    configureServer(server) {
      server.watcher.add(path.join(root, '*.theme'))
      server.watcher.on('change', (file) => {
        if (!file.endsWith('.theme') && !file.endsWith('names.ts')) return
        cache = null
        // A stylesheet is not worth a hot swap here: one reload is honest and cheap.
        server.ws.send({ type: 'full-reload' })
      })
    },
  }
}
