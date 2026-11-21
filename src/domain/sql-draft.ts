/**
 * Rules for the editable copy of a code block.
 *
 * The reply itself is never rewritten: an edit is a draft the card keeps beside
 * the block, and the draft is what runs while the editor is open. These rules
 * live here, away from the DOM, so they are testable.
 *
 * @module dsh-sqlboy/domain/sql-draft
 */

import { normalizeSql } from './sql-source.js'

/**
 * The SQL inside an editor's selection.
 * @param value - full editor text.
 * @param start - selection start offset.
 * @param end - selection end offset.
 * @returns the selected source, or null when the selection is empty or blank.
 */
export function sliceSelection(value: string, start: number, end: number): string | null {
  if (start === end) return null
  const text = normalizeSql(value.slice(Math.min(start, end), Math.max(start, end)))
  return text.length === 0 ? null : text
}

/**
 * Whether a draft differs from the block it was copied from. Leading and
 * trailing blank space does not count as a change.
 * @param draft - the edited text, or null when no draft exists.
 * @param original - the block as the reply shows it.
 * @returns true when running the draft would send different SQL.
 */
export function isDraftModified(draft: string | null, original: string): boolean {
  return draft !== null && normalizeSql(draft) !== normalizeSql(original)
}
