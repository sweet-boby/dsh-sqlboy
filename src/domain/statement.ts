/**
 * Statement classification for one SQL source: what the code block asks the
 * database to do, independent of any transport or UI.
 *
 * @module dsh-sqlboy/domain/statement
 */

/** What a statement does, in the vocabulary the read-only policy speaks. */
export type StatementKind = 'read' | 'write' | 'ddl' | 'session' | 'unknown'

/** The classified shape of one SQL source. */
export interface StatementInfo {
  /** Behaviour class of the first statement in the source. */
  readonly kind: StatementKind
  /** Upper-cased leading keyword of the first statement, or an empty string. */
  readonly keyword: string
  /** How many non-empty statements the source contains. */
  readonly statements: number
}

const READ_KEYWORDS = new Set(['SELECT', 'WITH', 'SHOW', 'DESCRIBE', 'DESC', 'EXPLAIN', 'ANALYZE', 'VALUES', 'TABLE'])
const WRITE_KEYWORDS = new Set(['INSERT', 'UPDATE', 'DELETE', 'REPLACE', 'MERGE', 'UPSERT', 'TRUNCATE', 'LOAD', 'COPY'])
const DDL_KEYWORDS = new Set([
  'CREATE', 'ALTER', 'DROP', 'RENAME', 'COMMENT', 'GRANT', 'REVOKE', 'VACUUM', 'OPTIMIZE', 'REFRESH',
])
const SESSION_KEYWORDS = new Set(['USE', 'SET', 'BEGIN', 'START', 'COMMIT', 'ROLLBACK', 'SAVEPOINT', 'CALL', 'DO'])

/** Kinds a read-only deployment lets through. */
const READ_ONLY_KINDS: ReadonlySet<StatementKind> = new Set<StatementKind>(['read'])

/**
 * Whether a statement class may run under a read-only policy.
 * @param kind - classification of the statement about to run.
 * @returns true when the statement only reads.
 */
export function isReadOnlyKind(kind: StatementKind): boolean {
  return READ_ONLY_KINDS.has(kind)
}

const QUOTES = new Set(["'", '"', '\u0060'])

/**
 * Strip line and block comments so classification sees the statement itself.
 * String literals are preserved: a keyword inside a quoted value is data.
 * @param sql - raw SQL source.
 * @returns the same source with comments replaced by a single space.
 */
export function stripComments(sql: string): string {
  let out = ''
  let index = 0
  while (index < sql.length) {
    const char = sql[index]
    const next = sql[index + 1]
    if (char === '-' && next === '-') {
      const end = sql.indexOf('\n', index)
      index = end === -1 ? sql.length : end
      out += ' '
      continue
    }
    if (char === '#') {
      const end = sql.indexOf('\n', index)
      index = end === -1 ? sql.length : end
      out += ' '
      continue
    }
    if (char === '/' && next === '*') {
      const end = sql.indexOf('*/', index + 2)
      index = end === -1 ? sql.length : end + 2
      out += ' '
      continue
    }
    if (char !== undefined && QUOTES.has(char)) {
      const quote = char
      out += char
      index += 1
      while (index < sql.length) {
        const inner = sql[index]
        out += inner
        index += 1
        if (inner === '\\') {
          if (index < sql.length) {
            out += sql[index]
            index += 1
          }
          continue
        }
        if (inner === quote) break
      }
      continue
    }
    out += char
    index += 1
  }
  return out
}

/**
 * Count top-level statements: semicolons outside quotes and comments separate them.
 * @param sql - raw SQL source.
 * @returns the number of statements with any non-blank content.
 */
export function countStatements(sql: string): number {
  const cleaned = stripComments(sql)
  let statements = 0
  let segment = ''
  let quote: string | null = null
  for (let index = 0; index < cleaned.length; index += 1) {
    const char = cleaned[index]
    if (quote !== null) {
      if (char === '\\') {
        index += 1
        continue
      }
      if (char === quote) quote = null
      continue
    }
    if (char !== undefined && QUOTES.has(char)) {
      quote = char
      segment += char
      continue
    }
    if (char === ';') {
      if (segment.trim().length > 0) statements += 1
      segment = ''
      continue
    }
    segment += char
  }
  if (segment.trim().length > 0) statements += 1
  return statements
}

/**
 * Classify one SQL source by its leading keyword.
 * @param sql - raw SQL source from a fenced code block.
 * @returns the statement class, its leading keyword, and the statement count.
 */
export function classifySql(sql: string): StatementInfo {
  const cleaned = stripComments(sql).trim()
  const statements = countStatements(sql)
  const match = /^[A-Za-z]+/.exec(cleaned)
  const keyword = match === null ? '' : match[0].toUpperCase()
  return { kind: kindOf(keyword, cleaned), keyword, statements }
}

/** Map a leading keyword onto a {@link StatementKind}. */
function kindOf(keyword: string, cleaned: string): StatementKind {
  if (READ_KEYWORDS.has(keyword)) {
    // A WITH statement may still write: WITH ... INSERT is a write.
    if (keyword === 'WITH' && /\b(insert|update|delete|merge|replace)\b/i.test(cleaned)) return 'write'
    return 'read'
  }
  if (WRITE_KEYWORDS.has(keyword)) return 'write'
  if (DDL_KEYWORDS.has(keyword)) return 'ddl'
  if (SESSION_KEYWORDS.has(keyword)) return 'session'
  return 'unknown'
}
