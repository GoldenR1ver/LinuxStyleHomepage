/// <reference types="vite/client" />

/** Replaced at build time with an id that changes on every build. */
declare const __BUILD_ID__: string

/**
 * The parsed `.theme` files, emitted by vite/themes.ts so the page never parses
 * its own palette twice and the build is the only place a value is trusted.
 */
declare module 'virtual:theme-data' {
  import type { Theme } from '@home/core/style/theme'
  export const THEMES_DATA: Theme[]
}
