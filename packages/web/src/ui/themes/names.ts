/**
 * The styles this build carries, in the order `style 0`, `style 1` count.
 *
 * The list is explicit rather than derived from the folder, because `index.html`
 * names the light and dark defaults before any script runs and `style 0` must
 * mean one thing forever. A name here without a `.theme` file beside it is an
 * error the build refuses, not a style that quietly does nothing.
 */
export const THEMES = ['swiss', 'terminator'] as const
export type ThemeName = (typeof THEMES)[number]
