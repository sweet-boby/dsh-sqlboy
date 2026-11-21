/**
 * Reads what the user selected inside one rendered code block.
 *
 * The Host renders client-side only: this plugin cannot add a cursor or a line
 * gutter to someone else's <pre>, so a mouse selection is the way a reader says
 * "run this statement". Shiki splits lines into .line spans, and a selection can
 * start and end mid-line, so the fragment is rebuilt per line rather than
 * sliced from the whole block's text.
 *
 * @module dsh-sqlboy/client/selection
 */

import { joinSelectedLines } from '../domain/sql-selection.js'

/** Selector for one rendered line inside a highlighted block. */
const LINE_SELECTOR = '.line'

/**
 * The SQL the reader selected inside a code block.
 * @param code - the element holding the block's source.
 * @returns the selected source, or null when the selection is outside it or empty.
 */
export function readSelectionSql(code: HTMLElement): string | null {
  const selection = window.getSelection()
  if (selection === null || selection.isCollapsed || selection.rangeCount === 0) return null
  const range = selection.getRangeAt(0)
  if (!code.contains(range.startContainer) || !code.contains(range.endContainer)) return null
  const fragment = range.cloneContents()
  const lines = Array.from(fragment.querySelectorAll(LINE_SELECTOR)).map(line => line.textContent ?? '')
  if (lines.length > 0) return joinSelectedLines(lines)
  return joinSelectedLines(range.toString().split('\n'))
}
