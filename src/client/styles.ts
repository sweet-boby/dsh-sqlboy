/**
 * Card styles compiled from modular Tailwind CSS v4 sources under
 * `src/client/styles/` (tokens, toolbar, grid, filters).
 *
 * Every color, radius, and font bridges the Host's own design tokens with a
 * literal fallback so the card follows the active theme, while omitting
 * Tailwind's global Preflight reset so Host document styles stay untouched.
 *
 * @module dsh-sqlboy/client/styles
 */
import { COMPILED_CSS } from './styles.generated.js'

/** Style element id, so a re-mount cannot stack duplicates. */
export const STYLE_ID = 'dsh-sqlboy/styles'

/** The compiled Tailwind CSS card stylesheet. */
export const CSS = COMPILED_CSS

/**
 * Install the stylesheet once (updating text content if a newer build mounts).
 * @returns a disposer removing it.
 */
export function installStyles(): () => void {
  const existing = document.getElementById(STYLE_ID)
  if (existing !== null) {
    if (existing.textContent !== CSS) existing.textContent = CSS
    return () => { existing.remove() }
  }
  const style = document.createElement('style')
  style.id = STYLE_ID
  style.textContent = CSS
  document.head.appendChild(style)
  return () => { style.remove() }
}
