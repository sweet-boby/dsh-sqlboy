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

import { isSlsLanguage, looksLikeSlsQuery } from '../domain/sls-query.js'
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
  /** Whether the fence targets Aliyun SLS rather than a DBX SQL database. */
  readonly isSls?: boolean | undefined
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
  const heading = banner?.firstElementChild
  const text = heading?.querySelector('span')?.textContent ?? heading?.textContent ?? null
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
  const sql = normalizeSql(code.textContent ?? '')
  const label = readLabel(card)
  if (decideFenceLanguage(label, sql) === null) return null
  const isSls = isSlsLanguage(label ?? undefined) || looksLikeSlsQuery(sql)
  return { card, code, sql, label, isSls }
}

/**
 * Decide whether a rendered block should carry a runner.
 *
 * A SQL or SLS label wins outright. Any other label means the author asked for
 * another language, so the block is left alone even when its text looks like SQL
 * — a Python snippet full of SELECT strings must not gain a database button.
 * Only an unlabelled block is guessed at from its content.
 * @param label - lower-cased banner label, or null when the block printed none.
 * @param sql - normalized source text.
 * @returns the fence language, or null when this block is not SQL or SLS.
 */
export function decideFenceLanguage(label: string | null, sql: string): string | null {
  if (sql.length === 0) return null
  if (label !== null && (isSlsLanguage(label) || isSqlLanguage(label))) return label
  if (label !== null) return null
  if (looksLikeSlsQuery(sql)) return 'sls'
  return looksLikeSql(sql) ? 'sql' : null
}

/**
 * Every rendered fence card in the document.
 * @param root - container to search, normally document.body.
 * @returns the matching cards.
 */
export function allCards(root: ParentNode): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(CARD_SELECTOR))
}
