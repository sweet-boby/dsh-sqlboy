/**
 * Which source a run should send: the text the user selected, or the whole
 * block.
 *
 * The rendered conversation is read-only for this plugin, so a selection is the
 * only way to run one statement out of a block that holds several. The rule
 * lives here, away from the DOM, so it is testable.
 *
 * @module dsh-sqlboy/domain/sql-selection
 */

import { normalizeSql } from './sql-source.js'

/**
 * Join the selected lines of a code block into runnable SQL.
 * @param lines - one entry per rendered line the selection touches.
 * @returns normalized SQL, or null when the selection holds no source.
 */
export function joinSelectedLines(lines: readonly string[]): string | null {
  const text = normalizeSql(lines.join('\n'))
  return text.length === 0 ? null : text
}

/**
 * The source one run sends.
 * @param selected - text the user selected inside the block, or null.
 * @param fallback - the whole block.
 * @returns the selection when it holds any source, else the block.
 */
export function pickRunSql(selected: string | null, fallback: string): string {
  const trimmed = selected === null ? '' : normalizeSql(selected)
  return trimmed.length === 0 ? normalizeSql(fallback) : trimmed
}
