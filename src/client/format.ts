/**
 * Result renderings for the copy menu. Pure functions over a {@link ResultSet},
 * so they are testable without a DOM and reusable by any view.
 *
 * @module dsh-sqlboy/client/format
 */

import type { ResultSet } from '../domain/result-set.js'

/**
 * Flatten rows into objects keyed by column name. A row wider than the header
 * (a cell held a '|') keeps its extra values under a generated key instead of
 * dropping them.
 * @param result - the result set.
 * @returns one record per row.
 */
export function toRecords(result: ResultSet): Record<string, string | null>[] {
  return result.rows.map(row => {
    const record: Record<string, string | null> = {}
    const width = Math.max(row.length, result.columns.length)
    for (let index = 0; index < width; index += 1) {
      const column = result.columns[index] ?? 'column_' + String(index + 1)
      const cell = row[index]
      record[column] = cell === undefined || cell.isNull ? null : cell.text
    }
    return record
  })
}

/**
 * JSON rows.
 * @param result - the result set.
 * @returns pretty-printed JSON.
 */
export function formatJson(result: ResultSet): string {
  return JSON.stringify(toRecords(result), null, 2)
}

/**
 * Tab-separated text, header included.
 * @param result - the result set.
 * @returns TSV, one line per row.
 */
export function formatTsv(result: ResultSet): string {
  const lines = [result.columns.join('\t')]
  for (const row of result.rows) {
    lines.push(row.map(cell => (cell.isNull ? 'NULL' : cell.text.replace(/\t/g, ' '))).join('\t'))
  }
  return lines.join('\n')
}

/**
 * Markdown table of the rows, pipes escaped for re-pasting into a reply.
 * @param result - the result set.
 * @returns the table.
 */
export function formatMarkdown(result: ResultSet): string {
  const escape = (value: string): string => value.replace(/\|/g, '\\|').replace(/\n/g, ' ')
  const header = '| ' + result.columns.map(escape).join(' | ') + ' |'
  const separator = '| ' + result.columns.map(() => '---').join(' | ') + ' |'
  const body = result.rows.map(row => '| ' + row.map(cell => escape(cell.isNull ? 'NULL' : cell.text)).join(' | ') + ' |')
  return [header, separator, ...body].join('\n')
}

/**
 * SQL VALUES tuples, one per row, for pasting into a hand-written INSERT.
 * @param result - the result set.
 * @returns the tuples.
 */
export function formatValues(result: ResultSet): string {
  const literal = (value: string): string => "'" + value.replace(/'/g, "''") + "'"
  return result.rows
    .map(row => '(' + row.map(cell => (cell.isNull ? 'NULL' : literal(cell.text))).join(', ') + ')')
    .join(',\n')
}
