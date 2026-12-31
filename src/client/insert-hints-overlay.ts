/**
 * Non-destructive read-only overlay rendering DBX-style inline column hints
 * on chat SQL code cards that contain `INSERT` / `REPLACE ... VALUES (...)`.
 *
 * The Host's original `<div data-code-block-content>` stays untouched in the
 * DOM and is only visually hidden via `data-dsb-hinted="true"` on the card
 * while the hinted mirror is mounted as a sibling.
 *
 * @module dsh-sqlboy/client/insert-hints-overlay
 */

import { extractInsertColumnHints } from '../domain/sql-insert-hints.js'
import { renderHighlightedSqlToDom } from './sql-preview.js'
import { attachMouseHorizontalScroll } from './ui/mouse-scroll.js'

/** Manages a sibling syntax-highlighted + column-hinted mirror for one card. */
export class OriginalInsertHints {
  private readonly host: HTMLDivElement
  private readonly code: HTMLElement
  private readonly detachMouseScroll: () => void
  private cachedSource = ''
  private cachedHintsCount = 0
  private renderedSource: string | null = null
  private active = false

  constructor(private readonly card: HTMLElement) {
    const doc = card.ownerDocument
    this.host = doc.createElement('div')
    this.host.className = 'dsb-root dsb-hinted-block'
    this.host.dataset.dsbHintedBlock = 'true'
    const pre = doc.createElement('pre')
    pre.className = 'dsb-sql-preview dsb-hinted-pre'
    pre.tabIndex = 0
    this.code = doc.createElement('code')
    pre.append(this.code)
    this.host.append(pre)
    this.detachMouseScroll = attachMouseHorizontalScroll(pre)
  }

  /** The visible hinted `<code>` element while active, otherwise null. */
  get activeCode(): HTMLElement | null {
    return this.active ? this.code : null
  }

  /**
   * Sync the overlay against the latest raw SQL source.
   *
   * @param source - current textContent of the Host's original `<code>`.
   * @param suppressed - true while edit mode is open or card targets SLS.
   * @returns the active hinted `<code>` element when shown, or null.
   */
  update(source: string, suppressed: boolean): HTMLElement | null {
    if (source !== this.cachedSource) {
      this.cachedSource = source
      this.cachedHintsCount = suppressed ? -1 : extractInsertColumnHints(source).length
    }
    if (suppressed) {
      this.hide()
      return null
    }
    const hints = this.cachedHintsCount === -1
      ? extractInsertColumnHints(source)
      : this.cachedHintsCount === 0
        ? []
        : this.renderedSource === source
          ? null
          : extractInsertColumnHints(source)
    if (hints !== null) this.cachedHintsCount = hints.length
    if (this.cachedHintsCount === 0) {
      this.hide()
      return null
    }
    if (this.renderedSource !== source && hints !== null) {
      this.code.replaceChildren(renderHighlightedSqlToDom(this.card.ownerDocument, source, hints))
      this.renderedSource = source
    }
    this.card.dataset.dsbHinted = 'true'
    if (this.host.parentElement !== this.card) {
      const content = this.card.querySelector('[data-code-block-content]')
      if (content !== null) content.after(this.host)
      else this.card.append(this.host)
    }
    this.active = true
    return this.code
  }

  private hide(): void {
    delete this.card.dataset.dsbHinted
    if (this.host.parentElement !== null) this.host.remove()
    this.active = false
  }

  /** Remove the overlay DOM and clear card data attributes. */
  dispose(): void {
    this.detachMouseScroll()
    this.hide()
    this.renderedSource = null
    this.cachedSource = ''
    this.cachedHintsCount = 0
  }
}
