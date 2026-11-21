/**
 * Table references inside one SQL source, for catalog lookups.
 *
 * Only the shape a conversation actually produces is recognised: an identifier
 * straight after FROM, JOIN, UPDATE, or INTO. Derived tables, comma joins, and
 * CTE names are not resolved here; a name that is not a table simply describes
 * nothing and costs one failed lookup.
 *
 * @module dsh-sqlboy/domain/sql-table
 */

import { stripComments } from './statement.js'

/** One table a statement reads or writes. */
export interface TableRef {
  /** Schema (database) the statement qualified the table with, or null. */
  readonly schema: string | null
  /** Table name without quoting or schema. */
  readonly table: string
  /** schema.table when the statement qualified it, else table. */
  readonly qualified: string
}

/** Keywords that introduce a table reference. */
const TABLE_KEYWORDS = /\b(?:from|join|update|into)\s+([^\s,;()]+)/gi

/** Single-quoted literals, which may contain SQL-looking words. */
const LITERAL = /'(?:[^'\\]|\\.)*'/g

/** Words that look like identifiers in that position but never name a table. */
const NOT_TABLES = new Set([
  'select', 'values', 'where', 'join', 'on', 'as', 'set', 'table', 'dual', 'lateral', 'unnest',
])

/** Longest identifier this module will hand to a catalog lookup. */
const MAX_IDENTIFIER = 128

/** Identifier characters: letters, digits, underscore, dollar, and anything non-ASCII. */
const IDENTIFIER = /^[A-Za-z0-9_$\u0080-\uFFFF]+$/u

/**
 * Table references in the order the statement names them.
 * @param sql - SQL source, usually one statement.
 * @param limit - most references to return.
 * @returns up to limit distinct references; empty when none is recognised.
 */
export function extractTableRefs(sql: string, limit = 6): TableRef[] {
  if (limit <= 0) return []
  const cleaned = stripComments(sql).replace(LITERAL, ' ')
  const refs: TableRef[] = []
  const seen = new Set<string>()
  TABLE_KEYWORDS.lastIndex = 0
  for (let match = TABLE_KEYWORDS.exec(cleaned); match !== null; match = TABLE_KEYWORDS.exec(cleaned)) {
    const raw = match[1] ?? ''
    const after = cleaned[(match.index ?? 0) + match[0].length]
    // A call-shaped reference is a table function, not a table.
    if (after === '(') continue
    const ref = parseReference(raw)
    if (ref === null) continue
    const key = ref.qualified.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    refs.push(ref)
    if (refs.length >= limit) break
  }
  return refs
}

/**
 * Turn one written identifier into a table reference.
 * @param raw - the token after the keyword, possibly quoted or schema-qualified.
 * @returns the reference, or null when the token cannot name a table.
 */
export function parseReference(raw: string): TableRef | null {
  const parts = raw.split('.').map(unquote)
  if (parts.length === 0 || parts.length > 2) return null
  for (const part of parts) {
    if (!isIdentifier(part)) return null
  }
  const table = parts[parts.length - 1] ?? ''
  if (NOT_TABLES.has(table.toLowerCase())) return null
  const schema = parts.length === 2 ? parts[0] ?? null : null
  return { schema, table, qualified: schema === null ? table : schema + '.' + table }
}

/** Whether a segment can be a database identifier. */
function isIdentifier(value: string): boolean {
  if (value.length === 0 || value.length > MAX_IDENTIFIER) return false
  // FROM 1 is arithmetic, never a table reference.
  if (/^\d+$/u.test(value)) return false
  return IDENTIFIER.test(value)
}

/** Drop the quoting a MySQL, ANSI, or SQL Server identifier may carry. */
function unquote(value: string): string {
  const trimmed = value.trim()
  if (trimmed.length >= 2) {
    const first = trimmed[0]
    const last = trimmed[trimmed.length - 1]
    if ((first === '\u0060' && last === '\u0060') || (first === '"' && last === '"')) {
      return trimmed.slice(1, -1)
    }
    if (first === '[' && last === ']') return trimmed.slice(1, -1)
  }
  return trimmed
}
