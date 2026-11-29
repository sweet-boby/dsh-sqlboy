/**
 * Result renderings for the copy menu. Pure functions over a {@link ResultSet},
 * so they are testable without a DOM and reusable by any view.
 *
 * @module dsh-sqlboy/client/format
 */

import type { ResultCell, ResultSet } from '../domain/result-set.js'
import { quoteIdentifier, quoteTableName, sqlLiteral } from '../domain/sql-pushdown.js'
import type { IdentifierQuote } from '../domain/sql-pushdown.js'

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

/**
 * RFC 4180 CSV with optional UTF-8 BOM for spreadsheet tools such as Excel.
 * @param result - the result set.
 * @param withBom - prepend UTF-8 BOM (defaults to true).
 * @returns CSV text.
 */
export function formatCsv(result: ResultSet, withBom = true): string {
  const escape = (value: string): string =>
    /[",\r\n]/.test(value) ? '"' + value.replace(/"/g, '""') + '"' : value
  const lines = [result.columns.map(escape).join(',')]
  for (const row of result.rows) {
    lines.push(row.map(cell => (cell.isNull ? '' : escape(cell.text))).join(','))
  }
  return (withBom ? '\uFEFF' : '') + lines.join('\r\n')
}

/**
 * Complete SQL INSERT statements for a result set.
 * @param result - the result set.
 * @param tableName - target table name, optionally schema-qualified.
 * @param style - identifier quoting convention.
 * @returns INSERT SQL script.
 */
export function formatInsert(
  result: ResultSet,
  tableName = 'table_name',
  style: IdentifierQuote = 'backtick',
): string {
  if (result.columns.length === 0 || result.rows.length === 0) return ''
  const table = quoteTableName(tableName, style)
  const cols = result.columns.map(column => quoteIdentifier(column, style)).join(', ')
  return result.rows
    .map(row => {
      const vals = result.columns.map((_, index) => {
        const cell = row[index]
        return cell === undefined || cell.isNull ? 'NULL' : sqlLiteral(cell.text, false)
      }).join(', ')
      return `INSERT INTO ${table} (${cols}) VALUES (${vals});`
    })
    .join('\n')
}

/**
 * Format one row as a pretty-printed JSON object.
 * @param columns - column headers.
 * @param row - cells of one row.
 * @returns JSON object string.
 */
export function formatRowJson(columns: readonly string[], row: readonly (ResultCell | undefined)[]): string {
  const record: Record<string, string | null> = {}
  const width = Math.max(columns.length, row.length)
  for (let index = 0; index < width; index += 1) {
    const column = columns[index] ?? 'column_' + String(index + 1)
    const cell = row[index]
    record[column] = cell === undefined || cell.isNull ? null : cell.text
  }
  return JSON.stringify(record, null, 2)
}

/**
 * Format one row as a single SQL INSERT statement.
 * @param columns - column headers.
 * @param row - cells of one row.
 * @param tableName - optional table name.
 * @param style - identifier quoting style.
 * @returns INSERT statement.
 */
export function formatRowInsert(
  columns: readonly string[],
  row: readonly (ResultCell | undefined)[],
  tableName = 'table_name',
  style: IdentifierQuote = 'backtick',
): string {
  const table = quoteTableName(tableName, style)
  const cols = columns.map(column => quoteIdentifier(column, style)).join(', ')
  const vals = columns.map((_, index) => {
    const cell = row[index]
    return cell === undefined || cell.isNull ? 'NULL' : sqlLiteral(cell.text, false)
  }).join(', ')
  return `INSERT INTO ${table} (${cols}) VALUES (${vals});`
}

/**
 * Deduplicated non-null SQL `IN (...)` list for a column or cell selection.
 * @param cells - cells to collect values from.
 * @param numeric - emit bare numbers when all values are numeric.
 * @returns SQL IN list such as `IN ('a', 'b')`, or `IN ()` when empty.
 */
export function formatColumnInList(cells: readonly (ResultCell | undefined)[], numeric = false): string {
  const seen = new Set<string>()
  const values: string[] = []
  for (const cell of cells) {
    if (cell === undefined || cell.isNull) continue
    if (seen.has(cell.text)) continue
    seen.add(cell.text)
    values.push(sqlLiteral(cell.text, false, numeric))
  }
  return `IN (${values.join(', ')})`
}

/**
 * Trigger a browser file download for text content.
 * @param filename - suggested file name.
 * @param content - UTF-8 text body.
 * @param mimeType - MIME type for the Blob.
 */
export function downloadTextFile(filename: string, content: string, mimeType: string): void {
  if (typeof document === 'undefined' || typeof Blob === 'undefined' || typeof URL === 'undefined') return
  const blob = new Blob([content], { type: mimeType })
  const href = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = href
  link.download = filename
  link.style.display = 'none'
  document.body.append(link)
  link.click()
  link.remove()
  window.setTimeout(() => { URL.revokeObjectURL(href) }, 1000)
}
