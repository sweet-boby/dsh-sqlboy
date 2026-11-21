import { countStatements } from './statement.js'

/** Executable text span; offsets are UTF-16 positions in the original source. */
export interface StatementRange {
  readonly from: number
  readonly start: number
  readonly to: number
}

/** Locate semicolon-delimited statements. Return null for ambiguous script syntax. */
export function statementRanges(sql: string): readonly StatementRange[] | null {
  const ranges: StatementRange[] = []
  let from = -1
  let start = -1
  function finish(to: number): void {
    if (start >= 0) ranges.push({ from, start, to })
    from = start = -1
  }
  for (let i = 0; i < sql.length;) {
    const char = sql.charAt(i)
    if (/\s/u.test(char)) { i++; continue }
    if (char === ';') { finish(++i); continue }
    if (from < 0) from = i
    if (sql.startsWith('--', i) || char === '#') {
      if (char === '-' && !/\s/u.test(sql.charAt(i + 2) || ' ')) return null
      const end = sql.indexOf('\n', i)
      i = end < 0 ? sql.length : end + 1
      continue
    }
    if (sql.startsWith('/*', i)) {
      const end = sql.indexOf('*/', i + 2)
      // Executable comments and nested comments depend on the server dialect.
      if (end < 0 || sql.startsWith('/*!', i) || /^\/\*m!/i.test(sql.slice(i, i + 4)) || sql.slice(i + 2, end).includes('/*')) return null
      i = end + 2
      continue
    }
    if (start < 0) start = i
    if (char === "'" || char === '"' || char === '`') {
      let closed = false
      for (i++; i < sql.length;) {
        const next = sql.charAt(i++)
        if (next === '\\') { i++; continue }
        if (next !== char) continue
        if (sql.charAt(i) === char) { i++; continue }
        closed = true
        break
      }
      if (!closed) return null
      continue
    }
    i++
  }
  finish(sql.length)
  // These scripts may use internal separators, batch commands or dialect-specific quoting.
  if (ranges.length !== countStatements(sql)
    || /(?:^|\n)\s*(?:DELIMITER\b|GO\s*(?:\d+\s*)?(?:--[^\n]*)?(?=\n|$)|\/\s*(?=\n|$))/i.test(sql)
    || /\$(?:[a-z_]\w*)?\$|\[[^\]\n]*;/i.test(sql)
    || ranges.some(range => /^(?:BEGIN\b|DECLARE\b|DO\b|CREATE\b[^;]*\b(?:PROCEDURE|FUNCTION|TRIGGER|EVENT|PACKAGE)\b)/i.test(sql.slice(range.start, range.to)))) return null
  return ranges
}

/** Resolve a nonempty selection only if it overlaps exactly one statement. */
export function statementForSelection(
  ranges: readonly StatementRange[], from: number, to: number,
): StatementRange | null {
  if (from >= to) return null
  let match: StatementRange | null = null
  for (const range of ranges) {
    if (range.start >= to) break
    if (from >= range.to) continue
    if (match !== null) return null
    match = range
  }
  return match
}
