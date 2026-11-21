/**
 * Vocabulary for recognising a SQL fenced code block in a conversation.
 *
 * The Host renders markdown fences as a card whose banner carries the fence
 * info string; this module owns the label vocabulary plus the content sniffing
 * used for fences that carry no usable label.
 *
 * @module dsh-sqlboy/domain/sql-source
 */

/** Fence info strings treated as SQL. Compared lower-cased. */
export const SQL_LANGUAGES: readonly string[] = [
  'sql', 'mysql', 'mariadb', 'postgres', 'postgresql', 'pgsql', 'sqlite', 'sqlite3',
  'sqlserver', 'tsql', 'mssql', 'plsql', 'oracle', 'hive', 'hivesql', 'sparksql',
  'starrocks', 'doris', 'clickhouse', 'duckdb', 'bigquery', 'snowflake', 'redshift', 'db2',
]

const SQL_LANGUAGE_SET = new Set(SQL_LANGUAGES)

/** Leading keywords that make unlabelled source recognisable as SQL. */
const SNIFF_KEYWORDS = new Set([
  'SELECT', 'WITH', 'SHOW', 'DESCRIBE', 'DESC', 'EXPLAIN', 'INSERT', 'UPDATE', 'DELETE',
  'CREATE', 'ALTER', 'DROP', 'TRUNCATE', 'USE', 'MERGE', 'REPLACE',
])

/**
 * Whether a fence info string names SQL.
 * @param label - the fence info string, or the banner label the Host printed.
 * @returns true when the label is part of the SQL vocabulary.
 */
export function isSqlLanguage(label: string | undefined): boolean {
  if (label === undefined) return false
  return SQL_LANGUAGE_SET.has(label.trim().toLowerCase())
}

/**
 * Whether unlabelled source reads like SQL. Conservative on purpose: the first
 * keyword must be a SQL verb and the body must carry a SQL-ish token, so that
 * an English paragraph starting with "Select ..." stays inert.
 * @param text - the code block text content.
 * @returns true when the block should be offered a run action.
 */
export function looksLikeSql(text: string): boolean {
  const sql = normalizeSql(text)
  if (sql.length === 0 || sql.length > 200_000) return false
  const match = /^[A-Za-z]+/.exec(sql)
  if (match === null) return false
  if (!SNIFF_KEYWORDS.has(match[0].toUpperCase())) return false
  return /\bFROM\b|\bINTO\b|\bSET\b|\bTABLE\b|\bWHERE\b|\bVALUES\b|=|\*|\(/i.test(sql)
}

/**
 * Normalize fence text into runnable SQL: LF newlines, no leading or trailing
 * blank space.
 * @param text - the code block text content.
 * @returns the SQL source to send to the database.
 */
export function normalizeSql(text: string): string {
  return text.replace(/\r\n/g, '\n').replace(/^\s+/, '').replace(/\s+$/, '')
}
