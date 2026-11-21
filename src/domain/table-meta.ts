/**
 * One table as the catalog lists it.
 *
 * DBX answers dbx_list_tables with markdown bullets, so the shape is parsed here
 * and nothing above this module sees the wire text.
 *
 * @module dsh-sqlboy/domain/table-meta
 */

/** A table the completion list can offer. */
export interface TableInfo {
  /** Bare table name, as it is written in a statement. */
  readonly name: string
  /** Comment the catalog carries, empty when it has none. */
  readonly comment: string
  /** Kind the catalog reported, for example BASE TABLE or VIEW; empty when unknown. */
  readonly kind: string
}

/** Most tables one listing keeps; a huge catalog must not become a payload. */
export const MAX_TABLES = 5000

/** `- name (KIND) -- comment`, the shape dbx_list_tables prints. */
const TABLE_LINE = /^[-*]\s+(\S+)(?:\s+\(([^)]*)\))?(?:\s+--\s*(.*))?$/u

/**
 * Parse one table listing.
 * @param text - the tool's text projection.
 * @returns the tables it lists, in the order printed.
 */
export function parseTableList(text: string): TableInfo[] {
  const tables: TableInfo[] = []
  for (const line of text.split('\n')) {
    if (tables.length >= MAX_TABLES) break
    const match = TABLE_LINE.exec(line.trim())
    if (match === null) continue
    const name = match[1]
    if (name === undefined || name.length === 0) continue
    tables.push({
      name,
      kind: match[2] === undefined ? '' : match[2].trim(),
      comment: match[3] === undefined ? '' : match[3].trim(),
    })
  }
  return tables
}
