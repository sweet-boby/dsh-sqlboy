/**
 * Pure SQL helpers for identifier quoting, literal formatting, and server-side
 * filter/sort/pagination pushdown by wrapping a single SELECT statement.
 *
 * Because DBX executes queries over MCP with a per-call row ceiling, wrapping a
 * truncated SELECT in `SELECT * FROM (<sql>) AS _dsb_q WHERE ... ORDER BY ...`
 * lets the reader search or sort the full dataset on the database server
 * without hand-rewriting the AI's SQL.
 *
 * @module dsh-sqlboy/domain/sql-pushdown
 */

import { classifySql } from './statement.js'

/** Quoting convention for SQL identifiers. */
export type IdentifierQuote = 'backtick' | 'double'

/** Supported column filter operators shared between client and pushdown SQL. */
export type FilterOperator =
  | 'contains'
  | 'not_contains'
  | 'eq'
  | 'neq'
  | 'starts_with'
  | 'ends_with'
  | 'gt'
  | 'gte'
  | 'lt'
  | 'lte'
  | 'between'
  | 'in'
  | 'is_null'
  | 'not_null'
  | 'regex'

/** Logical combinator for multiple column filters. */
export type FilterLogic = 'and' | 'or'

/** One column filter ready for SQL pushdown. */
export interface PushdownFilter {
  readonly column: string
  readonly operator: FilterOperator
  readonly value?: string | undefined
  readonly valueTo?: string | undefined
  readonly values?: readonly (string | null)[] | undefined
  readonly numeric?: boolean | undefined
}

/** One sort term ready for SQL pushdown. */
export interface PushdownSort {
  readonly column: string
  readonly direction: 'asc' | 'desc'
}

/** Complete server-side pushdown specification. */
export interface PushdownSpec {
  readonly filters: readonly PushdownFilter[]
  readonly logic: FilterLogic
  readonly sorts: readonly PushdownSort[]
  readonly limit?: number | undefined
  readonly offset?: number | undefined
  readonly quote?: IdentifierQuote | undefined
}

/** Clauses that cannot be safely wrapped inside a derived table. */
const UNWRAPPABLE_CLAUSES = /\b(?:into\s+(?:outfile|dumpfile)|for\s+update|lock\s+in\s+share\s+mode)\b/i

/** Strip trailing semicolons and outer whitespace from a statement. */
function trimStatement(sql: string): string {
  return sql.trim().replace(/;+\s*$/u, '').trim()
}

/**
 * Determine the identifier quoting style for a DBX engine string.
 * @param engine - engine name reported by DBX (for example 'mysql', 'postgresql').
 * @returns quoting convention.
 */
export function identifierQuoteForEngine(engine: string | null | undefined): IdentifierQuote {
  const normalized = (engine ?? '').toLowerCase()
  if (normalized.includes('postgres') || normalized === 'pg' || normalized.includes('oracle') || normalized.includes('sqlite') || normalized.includes('mssql') || normalized.includes('sqlserver')) {
    return 'double'
  }
  return 'backtick'
}

/**
 * Quote one SQL identifier safely.
 * @param name - column or table identifier.
 * @param style - quoting convention (defaults to backtick).
 * @returns the quoted identifier.
 */
export function quoteIdentifier(name: string, style: IdentifierQuote = 'backtick'): string {
  if (style === 'double') return '"' + name.replace(/"/g, '""') + '"'
  return '`' + name.replace(/`/g, '``') + '`'
}

/**
 * Quote a possibly schema-qualified table name (e.g. `db.users`).
 * @param qualified - table name, optionally with one schema prefix.
 * @param style - quoting convention.
 * @returns quoted table reference.
 */
export function quoteTableName(qualified: string, style: IdentifierQuote = 'backtick'): string {
  const parts = qualified.split('.').map(part => part.replace(/^["`[]|["`\]]$/g, '')).filter(Boolean)
  if (parts.length === 0) return quoteIdentifier('table_name', style)
  return parts.map(part => quoteIdentifier(part, style)).join('.')
}

/**
 * Format a cell value as a SQL literal.
 * @param text - raw cell text.
 * @param isNull - whether the cell is NULL.
 * @param numeric - emit bare number when true and text is a valid finite numeric literal.
 * @returns SQL literal string.
 */
export function sqlLiteral(text: string, isNull: boolean, numeric = false): string {
  if (isNull) return 'NULL'
  if (numeric && /^-?(?:0|[1-9]\d*)(?:\.\d+)?$/.test(text.trim())) {
    return text.trim()
  }
  return "'" + text.replace(/'/g, "''") + "'"
}

/** Escape LIKE pattern wildcards while preserving literal characters. */
function escapeLike(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/%/g, '\\%').replace(/_/g, '\\_')
}

/**
 * Whether a SQL text is a single SELECT/WITH query safe to wrap for pushdown.
 * @param sql - SQL text as executed.
 * @returns true when wrapping is supported.
 */
export function canPushdownSelect(sql: string): boolean {
  const trimmed = trimStatement(sql)
  if (trimmed.length === 0) return false
  const info = classifySql(trimmed)
  if (info.statements !== 1) return false
  if (info.keyword !== 'SELECT' && info.keyword !== 'WITH') return false
  return !UNWRAPPABLE_CLAUSES.test(trimmed)
}

/** Render one filter predicate into a SQL boolean expression, or null if incomplete. */
function renderFilter(filter: PushdownFilter, style: IdentifierQuote): string | null {
  const col = quoteIdentifier(filter.column, style)
  const numeric = filter.numeric === true

  if (filter.values !== undefined && filter.values.length > 0) {
    const includeNull = filter.values.some(value => value === null)
    const nonNull = filter.values.filter((value): value is string => value !== null)
    const parts: string[] = []
    if (nonNull.length > 0) {
      parts.push(`${col} IN (${nonNull.map(value => sqlLiteral(value, false, numeric)).join(', ')})`)
    }
    if (includeNull) parts.push(`${col} IS NULL`)
    if (parts.length === 0) return null
    return parts.length === 1 ? parts[0] ?? null : `(${parts.join(' OR ')})`
  }

  const value = filter.value ?? ''
  switch (filter.operator) {
    case 'is_null':
      return `${col} IS NULL`
    case 'not_null':
      return `${col} IS NOT NULL`
    case 'eq':
      return `${col} = ${sqlLiteral(value, false, numeric)}`
    case 'neq':
      return `${col} <> ${sqlLiteral(value, false, numeric)}`
    case 'gt':
      return `${col} > ${sqlLiteral(value, false, numeric)}`
    case 'gte':
      return `${col} >= ${sqlLiteral(value, false, numeric)}`
    case 'lt':
      return `${col} < ${sqlLiteral(value, false, numeric)}`
    case 'lte':
      return `${col} <= ${sqlLiteral(value, false, numeric)}`
    case 'between': {
      const to = filter.valueTo ?? ''
      if (value.length === 0 || to.length === 0) return null
      return `${col} BETWEEN ${sqlLiteral(value, false, numeric)} AND ${sqlLiteral(to, false, numeric)}`
    }
    case 'contains':
      return value.length === 0 ? null : `${col} LIKE ${sqlLiteral('%' + escapeLike(value) + '%', false)}`
    case 'not_contains':
      return value.length === 0 ? null : `${col} NOT LIKE ${sqlLiteral('%' + escapeLike(value) + '%', false)}`
    case 'starts_with':
      return value.length === 0 ? null : `${col} LIKE ${sqlLiteral(escapeLike(value) + '%', false)}`
    case 'ends_with':
      return value.length === 0 ? null : `${col} LIKE ${sqlLiteral('%' + escapeLike(value), false)}`
    case 'in': {
      const items = value.split(/[\n,]/).map(item => item.trim()).filter(Boolean)
      if (items.length === 0) return null
      return `${col} IN (${items.map(item => sqlLiteral(item, false, numeric)).join(', ')})`
    }
    case 'regex':
      if (value.length === 0) return null
      return style === 'double'
        ? `${col} ~ ${sqlLiteral(value, false)}`
        : `${col} REGEXP ${sqlLiteral(value, false)}`
  }
}

/**
 * Wrap a single SELECT/WITH query with WHERE / ORDER BY / LIMIT / OFFSET.
 * @param sql - original SQL statement.
 * @param spec - filter, sort, and pagination rules.
 * @returns wrapped SQL string, or null if the base SQL cannot be wrapped.
 */
export function buildPushdownSql(sql: string, spec: PushdownSpec): string | null {
  if (!canPushdownSelect(sql)) return null
  const inner = trimStatement(sql)
  const style = spec.quote ?? 'backtick'
  const predicates = spec.filters
    .map(filter => renderFilter(filter, style))
    .filter((clause): clause is string => clause !== null)
  const clauses: string[] = [`SELECT * FROM (\n${inner}\n) AS _dsb_q`]
  if (predicates.length > 0) {
    const glue = spec.logic === 'or' ? ' OR ' : ' AND '
    clauses.push('WHERE ' + predicates.join(glue))
  }
  if (spec.sorts.length > 0) {
    const terms = spec.sorts.map(sort => `${quoteIdentifier(sort.column, style)} ${sort.direction.toUpperCase()}`)
    clauses.push('ORDER BY ' + terms.join(', '))
  }
  if (spec.limit !== undefined && Number.isInteger(spec.limit) && spec.limit > 0) {
    const offset = spec.offset !== undefined && Number.isInteger(spec.offset) && spec.offset > 0 ? spec.offset : 0
    clauses.push(offset > 0 ? `LIMIT ${String(spec.limit)} OFFSET ${String(offset)}` : `LIMIT ${String(spec.limit)}`)
  }
  return clauses.join('\n')
}
