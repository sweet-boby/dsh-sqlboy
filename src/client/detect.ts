/**
 * Finds SQL code cards in the rendered conversation and reads their source.
 *
 * The Host renders every markdown fence as a card carrying a banner label (the
 * fence info string) and a content container; both are stable semantic hooks.
 * The <pre> itself carries no language class, so the banner label is the
 * primary signal and content sniffing covers unlabelled fences.
 *
 * @module dsh-sqlboy/client/detect
 */

import { isSqlLanguage, looksLikeSql, normalizeSql } from '../domain/sql-source.js'

/** One code card that can be run. */
export interface SqlFence {
  /** The card element the action bar attaches to. */
  readonly card: HTMLElement
  /** The element holding the source text. */
  readonly code: HTMLElement
  /** Source text at read time. */
  readonly sql: string
  /** Banner label, or null when the card printed none. */
  readonly label: string | null
}

/** Class every rendered fence card carries. */
export const CARD_SELECTOR = '.md-code-block'

/** Selector for the card body that holds the highlighted source. */
const CONTENT_SELECTOR = '[data-code-block-content] pre code'

/** Selector for the banner row. */
const BANNER_SELECTOR = '[data-code-block-banner]'

/**
 * Read one card's fence label from its banner.
 * @param card - the code card.
 * @returns the lower-cased label, or null.
 */
export function readLabel(card: HTMLElement): string | null {
  const banner = card.querySelector(BANNER_SELECTOR)
  const span = banner === null ? null : banner.querySelector('span')
  const text = span === null ? null : span.textContent
  if (text === null) return null
  const trimmed = text.trim()
  return trimmed.length === 0 ? null : trimmed.toLowerCase()
}

/**
 * Read the SQL source of a code card, when the card holds SQL.
 * @param card - the code card.
 * @returns the fence, or null when this card is not SQL.
 */
export function readFence(card: HTMLElement): SqlFence | null {
  const code = card.querySelector<HTMLElement>(CONTENT_SELECTOR)
  if (code === null) return null
  const text = code.textContent ?? ''
  const sql = normalizeSql(text)
  if (sql.length === 0) return null
  const label = readLabel(card)
  const labelledSql = label !== null && isSqlLanguage(label)
  if (!labelledSql && !looksLikeSql(sql)) return null
  return { card, code, sql, label }
}

/**
 * Every rendered fence card in the document.
 * @param root - container to search, normally document.body.
 * @returns the matching cards.
 */
export function allCards(root: ParentNode): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(CARD_SELECTOR))
}
