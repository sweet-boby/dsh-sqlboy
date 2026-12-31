/**
 * Pure SQL `INSERT` / `REPLACE ... VALUES (...)` inline column-hint extractor.
 *
 * Emits exact UTF-16 offsets where each value expression begins inside every
 * tuple so read-only previews and CodeMirror editors can show DBX-style inline
 * column badges without mutating the underlying SQL text.
 *
 * @module dsh-sqlboy/domain/sql-insert-hints
 */

/** One inline column badge anchored at the start of a value expression. */
export interface InsertColumnHint {
  /** UTF-16 offset in the SQL source where the value expression starts. */
  readonly pos: number
  /** Column name, or `! #<n>` when the tuple has more values than columns. */
  readonly label: string
  /** Zero-based position inside the value tuple. */
  readonly index: number
  /** Total number of target columns for this statement. */
  readonly totalColumns: number
  /** Zero-based row tuple index within the statement's `VALUES` clause. */
  readonly rowIndex: number
  /** True when `index >= totalColumns`. */
  readonly overflow: boolean
}

/** Optional configuration for {@link extractInsertColumnHints}. */
export interface InsertHintOptions {
  /** Resolve columns synchronously for column-less `INSERT INTO tbl VALUES (...)`. */
  readonly resolveColumns?: (table: string) => readonly string[] | null | undefined
  /** Maximum number of hints to emit (defaults to 2000). */
  readonly maxHints?: number
}

type TokenKind = 'word' | 'quoted' | 'punct' | 'other'

interface SqlToken {
  readonly kind: TokenKind
  readonly raw: string
  readonly start: number
  readonly end: number
}

const DEFAULT_MAX_HINTS = 2000

const MODIFIER_KEYWORDS = new Set([
  'LOW_PRIORITY',
  'DELAYED',
  'HIGH_PRIORITY',
  'IGNORE',
  'OVERWRITE',
  'INTO',
  'TABLE',
])

const REJECT_AFTER_INSERT = new Set(['ON', 'SELECT', 'VALUES', 'VALUE', 'SET'])

const IDENT_START_RE = /[A-Za-z_$\u0080-\uFFFF]/u
const IDENT_CONT_RE = /[\w$\u0080-\uFFFF]/u
const DOLLAR_TAG_RE = /^\$(?:[A-Za-z_]\w*)?\$/u
const PUNCT_CHARS = new Set(['(', ')', ',', ';', '.'])

/**
 * Scan SQL into significant tokens, skipping whitespace and comments while
 * preserving exact UTF-16 offsets.
 */
function tokenize(sql: string): SqlToken[] {
  const tokens: SqlToken[] = []
  const len = sql.length
  let i = 0

  while (i < len) {
    const ch = sql[i]!
    const next = sql[i + 1]

    if (/\s/u.test(ch)) {
      i += 1
      continue
    }

    // Line comments: -- ... or # ...
    if ((ch === '-' && next === '-') || ch === '#') {
      const nl = sql.indexOf('\n', i)
      i = nl === -1 ? len : nl + 1
      continue
    }

    // Block comments: /* ... */
    if (ch === '/' && next === '*') {
      const end = sql.indexOf('*/', i + 2)
      i = end === -1 ? len : end + 2
      continue
    }

    // PostgreSQL dollar-quoted string: $tag$...$tag$
    if (ch === '$') {
      const match = DOLLAR_TAG_RE.exec(sql.slice(i))
      if (match !== null) {
        const tag = match[0]
        const close = sql.indexOf(tag, i + tag.length)
        const end = close === -1 ? len : close + tag.length
        tokens.push({ kind: 'quoted', raw: sql.slice(i, end), start: i, end })
        i = end
        continue
      }
    }

    // Single-, double-, or backtick-quoted token
    if (ch === "'" || ch === '"' || ch === '`') {
      const quote = ch
      const start = i
      i += 1
      while (i < len) {
        const cur = sql[i]!
        if (quote !== '`' && cur === '\\') {
          i += 2
          continue
        }
        if (cur === quote) {
          if (sql[i + 1] === quote) {
            i += 2
            continue
          }
          i += 1
          break
        }
        i += 1
      }
      tokens.push({ kind: 'quoted', raw: sql.slice(start, i), start, end: i })
      continue
    }

    // Single-line bracket-quoted identifier: [col]
    if (ch === '[') {
      const close = sql.indexOf(']', i + 1)
      const nl = sql.indexOf('\n', i + 1)
      if (close !== -1 && (nl === -1 || close < nl)) {
        const end = close + 1
        tokens.push({ kind: 'quoted', raw: sql.slice(i, end), start: i, end })
        i = end
        continue
      }
    }

    if (PUNCT_CHARS.has(ch)) {
      tokens.push({ kind: 'punct', raw: ch, start: i, end: i + 1 })
      i += 1
      continue
    }

    if (IDENT_START_RE.test(ch)) {
      const start = i
      i += 1
      while (i < len && IDENT_CONT_RE.test(sql[i]!)) i += 1
      tokens.push({ kind: 'word', raw: sql.slice(start, i), start, end: i })
      continue
    }

    // Number or operator run until next delimiter, comment, or quote.
    const start = i
    i += 1
    while (i < len) {
      const cur = sql[i]!
      const after = sql[i + 1]
      if (
        /\s/u.test(cur)
        || PUNCT_CHARS.has(cur)
        || cur === "'"
        || cur === '"'
        || cur === '`'
        || cur === '['
        || cur === '#'
        || (cur === '-' && after === '-')
        || (cur === '/' && after === '*')
        || (cur === '$' && DOLLAR_TAG_RE.test(sql.slice(i)))
      ) break
      i += 1
    }
    tokens.push({ kind: 'other', raw: sql.slice(start, i), start, end: i })
  }

  return tokens
}

function isKeyword(token: SqlToken | undefined, upper: string): boolean {
  return token !== undefined && token.kind === 'word' && token.raw.toUpperCase() === upper
}

function isPunct(token: SqlToken | undefined, ch: string): boolean {
  return token !== undefined && token.kind === 'punct' && token.raw === ch
}

function unquoteIdentifier(token: SqlToken): string | null {
  if (token.kind === 'word') return token.raw
  if (token.kind !== 'quoted') return null
  const { raw } = token
  if (raw.length < 2) return null
  if (raw.startsWith('`') && raw.endsWith('`')) {
    return raw.slice(1, -1).replace(/``/gu, '`')
  }
  if (raw.startsWith('"') && raw.endsWith('"')) {
    return raw.slice(1, -1).replace(/""/gu, '"')
  }
  if (raw.startsWith('[') && raw.endsWith(']')) {
    return raw.slice(1, -1)
  }
  return null
}

function skipBalancedParens(tokens: readonly SqlToken[], openIndex: number): number | null {
  let depth = 0
  for (let i = openIndex; i < tokens.length; i += 1) {
    const token = tokens[i]!
    if (isPunct(token, '(')) depth += 1
    else if (isPunct(token, ')')) {
      depth -= 1
      if (depth === 0) return i + 1
    }
  }
  return null
}

function readQualifiedTable(tokens: readonly SqlToken[], start: number): { table: string; next: number } | null {
  const firstToken = tokens[start]
  if (firstToken === undefined) return null
  const first = unquoteIdentifier(firstToken)
  if (first === null || first.length === 0) return null
  const parts = [first]
  let idx = start + 1
  while (isPunct(tokens[idx], '.')) {
    const nextTok = tokens[idx + 1]
    if (nextTok === undefined) break
    const seg = unquoteIdentifier(nextTok)
    if (seg === null || seg.length === 0) break
    parts.push(seg)
    idx += 2
  }
  return { table: parts.join('.'), next: idx }
}

function parseColumnList(tokens: readonly SqlToken[], openIndex: number): { columns: string[]; next: number } | null {
  if (!isPunct(tokens[openIndex], '(')) return null
  const columns: string[] = []
  let idx = openIndex + 1
  let expecting = true

  while (idx < tokens.length) {
    const tok = tokens[idx]!
    if (isPunct(tok, ')')) {
      return columns.length > 0 ? { columns, next: idx + 1 } : null
    }
    if (isPunct(tok, ',')) {
      if (expecting) return null
      expecting = true
      idx += 1
      continue
    }
    if (!expecting) return null
    const name = unquoteIdentifier(tok)
    if (name === null || name.length === 0) return null
    columns.push(name)
    expecting = false
    idx += 1
  }
  return null
}

/**
 * Extract inline column hints for every `INSERT` / `REPLACE ... VALUES (...)`
 * statement in `sql`.
 *
 * @param sql - raw SQL source string.
 * @param options - optional column resolver (for column-less inserts) and hint cap.
 * @returns hints ordered by ascending UTF-16 `pos`.
 */
export function extractInsertColumnHints(
  sql: string,
  options?: InsertHintOptions,
): readonly InsertColumnHint[] {
  if (sql.length === 0) return []
  const maxHints = options?.maxHints ?? DEFAULT_MAX_HINTS
  if (maxHints <= 0) return []

  const tokens = tokenize(sql)
  const hints: InsertColumnHint[] = []
  let parenDepth = 0

  for (let i = 0; i < tokens.length && hints.length < maxHints; i += 1) {
    const tok = tokens[i]!
    if (isPunct(tok, '(')) {
      parenDepth += 1
      continue
    }
    if (isPunct(tok, ')')) {
      parenDepth = Math.max(0, parenDepth - 1)
      continue
    }
    if (parenDepth !== 0 || tok.kind !== 'word') continue

    const upper = tok.raw.toUpperCase()
    if (upper !== 'INSERT' && upper !== 'REPLACE') continue
    // Ignore string/SQL function calls such as SELECT INSERT(...) or REPLACE(...).
    if (isPunct(tokens[i + 1], '(')) continue

    let cursor = i + 1
    while (cursor < tokens.length && tokens[cursor]!.kind === 'word' && MODIFIER_KEYWORDS.has(tokens[cursor]!.raw.toUpperCase())) {
      cursor += 1
    }

    const afterMod = tokens[cursor]
    if (
      afterMod === undefined
      || isPunct(afterMod, '(')
      || isPunct(afterMod, ';')
      || (afterMod.kind === 'word' && REJECT_AFTER_INSERT.has(afterMod.raw.toUpperCase()))
    ) continue

    const tableRef = readQualifiedTable(tokens, cursor)
    if (tableRef === null) continue
    cursor = tableRef.next

    // Optional table alias: INSERT INTO tbl AS t (...) VALUES (...)
    if (isKeyword(tokens[cursor], 'AS') && tokens[cursor + 1] !== undefined && unquoteIdentifier(tokens[cursor + 1]!) !== null) {
      cursor += 2
    }

    // Optional MySQL PARTITION (...) clause.
    if (isKeyword(tokens[cursor], 'PARTITION') && isPunct(tokens[cursor + 1], '(')) {
      const skipped = skipBalancedParens(tokens, cursor + 1)
      if (skipped === null) continue
      cursor = skipped
    }

    let columns: readonly string[] | null = null
    if (isPunct(tokens[cursor], '(')) {
      const parsedCols = parseColumnList(tokens, cursor)
      if (parsedCols === null) continue
      columns = parsedCols.columns
      cursor = parsedCols.next
    }

    // Optional PostgreSQL OVERRIDING (SYSTEM|USER) VALUE clause.
    if (isKeyword(tokens[cursor], 'OVERRIDING')) {
      if (
        (isKeyword(tokens[cursor + 1], 'SYSTEM') || isKeyword(tokens[cursor + 1], 'USER'))
        && isKeyword(tokens[cursor + 2], 'VALUE')
      ) {
        cursor += 3
      }
    }

    if (!isKeyword(tokens[cursor], 'VALUES') && !isKeyword(tokens[cursor], 'VALUE')) continue
    cursor += 1

    if (columns === null) {
      const resolved = options?.resolveColumns?.(tableRef.table)
      if (resolved === null || resolved === undefined || resolved.length === 0) continue
      columns = resolved
    }

    let rowIndex = 0
    while (cursor < tokens.length && hints.length < maxHints) {
      // Optional MySQL 8 ROW keyword before each tuple: VALUES ROW(1, 2), ROW(3, 4)
      if (isKeyword(tokens[cursor], 'ROW') && isPunct(tokens[cursor + 1], '(')) {
        cursor += 1
      }
      if (!isPunct(tokens[cursor], '(')) break
      cursor += 1

      let valueIndex = 0
      let expectingValue = true
      let depth = 0

      while (cursor < tokens.length) {
        const inner = tokens[cursor]!
        if (depth === 0 && (isPunct(inner, ')') || isPunct(inner, ';'))) {
          break
        }
        if (depth === 0 && isPunct(inner, ',')) {
          valueIndex += 1
          expectingValue = true
          cursor += 1
          continue
        }

        if (expectingValue) {
          const overflow = valueIndex >= columns.length
          hints.push({
            pos: inner.start,
            label: overflow ? `! #${String(valueIndex + 1)}` : columns[valueIndex]!,
            index: valueIndex,
            totalColumns: columns.length,
            rowIndex,
            overflow,
          })
          expectingValue = false
          if (hints.length >= maxHints) break
        }

        if (isPunct(inner, '(')) depth += 1
        else if (isPunct(inner, ')')) depth = Math.max(0, depth - 1)
        cursor += 1
      }

      if (cursor < tokens.length && isPunct(tokens[cursor], ')')) {
        cursor += 1
      } else {
        break
      }

      if (isPunct(tokens[cursor], ',')) {
        cursor += 1
        rowIndex += 1
        continue
      }
      break
    }

    i = Math.max(i, cursor - 1)
  }

  return hints
}
