import { readdirSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { chooseTheme, THEMES } from './index'
import { parseTheme, ThemeError } from '@home/core/style/theme'

/** Resolve a sibling file of this test, so it works from the source tree. */
function sibling(name: string): string {
  return new URL(`./${name}`, import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')
}

function files(extension: string): string[] {
  return readdirSync(new URL('.', import.meta.url))
    .filter((name) => name.endsWith(extension))
    .map((name) => name.slice(0, -extension.length))
}

/**
 * The invariant worth keeping is the one that once broke: the list and the
 * folder must not drift apart. It is now stronger than "a file exists" — every
 * `.theme` must also parse against the token vocabulary, so a typo fails here
 * instead of blanking a page.
 */
describe('themes', () => {
  it('has a theme file for every name it lists, and parses it', () => {
    for (const name of THEMES) {
      const theme = parseTheme(name, readFileSync(sibling(`${name}.theme`), 'utf8'))
      expect(theme.name).toBe(name)
      expect(theme.tokens['--bg']).toBeTruthy()
      expect(theme.tokens['--fg']).toBeTruthy()
    }
  })

  it('lists every theme file in the folder', () => {
    expect(new Set(files('.theme'))).toEqual(new Set(THEMES))
  })

  it('derives the chrome from the ground, so a theme cannot disagree with itself', () => {
    const light = parseTheme('a', '--bg: #ffffff\n')
    const dark = parseTheme('b', '--bg: #191815\n')
    expect(light.scheme).toBe('light')
    expect(dark.scheme).toBe('dark')
    // An explicit header wins, for a ground that sits on the fence.
    expect(parseTheme('c', 'scheme: dark\n--bg: #808080\n').scheme).toBe('dark')
  })

  it('refuses a token the page does not read', () => {
    expect(() => parseTheme('x', '--bg: #fff\n--bgcolour: #000\n')).toThrow(ThemeError)
  })

  it('refuses a value that is not the right kind', () => {
    expect(() => parseTheme('x', '--bg: #fff\n--cmd-gap: red\n')).toThrow(ThemeError)
  })

  it('refuses anything that could reach the network or escape the declaration', () => {
    // A theme file is untrusted input: a background image would be a request
    // the reader never made.
    expect(() => parseTheme('x', '--bg: url(https://evil.test/x)\n')).toThrow(ThemeError)
    expect(() => parseTheme('x', '--bg: #fff;\n--fg: #000\n')).toThrow(ThemeError)
  })

  it('refuses an alias to a token that does not exist', () => {
    expect(() => parseTheme('x', '--bg: #fff\n--line: var(--nope)\n')).toThrow(ThemeError)
    // A real alias, and a token inherited from app.css's defaults, both pass.
    expect(parseTheme('x', '--bg: #fff\n--rule: #ddd\n--line: var(--rule)\n').tokens['--line']).toBe('var(--rule)')
  })

  it('opens in the style the machine asks for before anyone chooses', () => {
    expect(chooseTheme(null, true)).toBe('terminator')
    expect(chooseTheme(null, false)).toBe('swiss')
    // A name that is not a theme is not a choice.
    expect(chooseTheme('paper', true)).toBe('terminator')
  })

  it('lets an explicit choice beat the machine', () => {
    expect(chooseTheme('swiss', true)).toBe('swiss')
    expect(chooseTheme('terminator', false)).toBe('terminator')
  })
})
