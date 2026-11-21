/**
 * Reads the text the DBX MCP server produces. Every DBX tool answers with
 * Markdown, so this module is the only place that knows the wire spelling, and
 * it is written against observed output rather than against Markdown in
 * general. Three wire facts drive the design:
 *
 * 1. A cell containing '|' is written back verbatim — there is no escape — so
 *    such a row parses into more cells than the header has. That is
 *    unrecoverable on this transport, so the row is kept whole and the table is
 *    flagged ragged instead of silently shifting values.
 * 2. A cell containing a newline is written back verbatim too, so one logical
 *    row can span several physical lines. A line that does not start with '|'
 *    continues the row above it.
 * 3. A cell longer than the requested window ends with
 *    " [chars 0..200; next cell_char_offset=200]". The marker is stripped and
 *    counted, and the cell keeps the text that did arrive.
 *
 * The result tally is "(4 rows, 2546ms)" — row count and server time together.
 *
 * @module dsh-sqlboy/infrastructure/dbx/markdown-table
 */

/** One cell after wire decoding. */
export interface ParsedCell {
  /** Cell text with any truncation marker removed. */
  readonly text: string
  /** The cell rendered as the literal NULL. */
  readonly isNull: boolean
}

/** Everything one tool response says about its table. */
export interface ParsedTable {
  /** Header cells, in order. */
  readonly header: readonly string[]
  /** Body rows, cell count not necessarily equal to the header's. */
  readonly rows: readonly (readonly ParsedCell[])[]
  /** Row count the server reported, or null when it reported none. */
  readonly rowCount: number | null
  /** Server-side execution time the tally carried, or null. */
  readonly serverMs: number | null
  /** At least one row's cell count differed from the header's. */
  readonly ragged: boolean
  /** Cells that arrived truncated by the transport window. */
  readonly truncatedCells: number
  /** Affected-row count for a statement with no result set. */
  readonly affectedRows: number | null
  /** Server messages reported alongside the table. */
  readonly messages: readonly string[]
}

/** Marker DBX appends to a cell it cut at the transport window. */
const TRUNCATION_MARKER = /\s*\[chars \d+\.\.\d+; next cell_char_offset=\d+\]$/

/** The tally DBX prints after a result table. */
const ROW_TALLY = /^\((\d+) rows?, ([\d.]+)ms\)$/

/** Older/other tally spelling kept for tolerance. */
const ROW_TALLY_ALT = /^(\d+) row\(s\)$/

/** Notice DBX prints between the last result row and its tally. */
const ROW_CAP_NOTICE = /^\.\.\. \(showing \d+ rows?; the \d+-row cap was reached — the result may be truncated\)$/u

/** Separator row of a Markdown table. */
const SEPARATOR = /^\|?[\s:-]*(\|[\s:-]*)+\|?$/

/**
 * Split one logical table line into cells.
 * @param line - a line (possibly multi-line, when a cell held a newline) that
 * starts and ends with a pipe.
 * @returns trimmed cells, with escaped pipes decoded when present.
 */
export function splitTableLine(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, '').replace(/\|$/, '')
  const cells: string[] = []
  let current = ''
  for (let index = 0; index < trimmed.length; index += 1) {
    const char = trimmed[index]
    if (char === '\\' && trimmed[index + 1] === '|') {
      current += '|'
      index += 1
      continue
    }
    if (char === '|') {
      cells.push(current.trim())
      current = ''
      continue
    }
    current += char
  }
  cells.push(current.trim())
  return cells
}

/** Whether a line is a table's separator row. */
function isSeparator(line: string): boolean {
  return SEPARATOR.test(line.trim()) && line.includes('-')
}

/**
 * Decode one cell.
 * @param raw - the cell as written on the wire.
 * @returns the cell and whether the transport truncated it.
 */
function decodeCell(raw: string): { cell: ParsedCell; truncated: boolean } {
  const truncated = TRUNCATION_MARKER.test(raw)
  const text = truncated ? raw.replace(TRUNCATION_MARKER, '') : raw
  return { cell: { text, isNull: text === 'NULL' }, truncated }
}

/**
 * Read the trailing tally.
 * @param lines - every line of the response.
 * @returns the tally, or null when the response carries none.
 */
export function readRowTally(lines: readonly string[]): { rowCount: number; serverMs: number | null } | null {
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    const line = (lines[index] ?? '').trim()
    const tally = ROW_TALLY.exec(line)
    if (tally !== null) {
      return { rowCount: Number(tally[1]), serverMs: Number(tally[2]) }
    }
    const alternative = ROW_TALLY_ALT.exec(line)
    if (alternative !== null) return { rowCount: Number(alternative[1]), serverMs: null }
  }
  return null
}

/**
 * Read the server-message list DBX appends after a result.
 * @param text - the whole tool response.
 * @returns the messages, empty when the response carries none.
 */
export function parseServerMessages(text: string): string[] {
  const marker = text.indexOf('Server messages:')
  if (marker === -1) return []
  return text
    .slice(marker + 'Server messages:'.length)
    .split('\n')
    .map(line => line.trim())
    .filter(line => line.startsWith('- '))
    .map(line => line.slice(2).trim())
}

/**
 * Index of a header cell by lower-cased name.
 * @param header - header cells.
 * @param name - lower-cased column name to find.
 * @returns the index, or -1.
 */
export function columnIndex(header: readonly string[], name: string): number {
  return header.findIndex(cell => cell.toLowerCase() === name)
}

/**
 * Decode one tool response into a table plus its tallies.
 * @param text - the whole tool response.
 * @returns the decoded table, or null when the response holds no table and no tally.
 */
export function parseToolText(text: string): ParsedTable | null {
  const lines = text.split('\n')
  const messages = parseServerMessages(text)
  const tally = readRowTally(lines)
  const headerIndex = lines.findIndex(line => line.trim().startsWith('|'))
  if (headerIndex === -1) {
    const affected = /(\d+) rows? affected/i.exec(text)
    if (affected === null && tally === null) return null
    return {
      header: [],
      rows: [],
      rowCount: tally?.rowCount ?? 0,
      serverMs: tally?.serverMs ?? null,
      ragged: false,
      truncatedCells: 0,
      affectedRows: affected === null ? null : Number(affected[1]),
      messages,
    }
  }
  const header = splitTableLine(lines[headerIndex] ?? '')
  const firstBody = headerIndex + (isSeparator(lines[headerIndex + 1] ?? '') ? 2 : 1)

  // Join physical lines back into logical rows: DBX writes a newline inside a
  // cell verbatim, so a line that does not open with a pipe continues the row.
  const logical: string[] = []
  for (let index = firstBody; index < lines.length; index += 1) {
    const line = lines[index] ?? ''
    const trimmed = line.trim()
    if (trimmed === '') break
    if (ROW_TALLY.test(trimmed) || ROW_TALLY_ALT.test(trimmed)) break
    if (trimmed.startsWith('Server messages:')) break
    if (ROW_CAP_NOTICE.test(trimmed) && logical.at(-1)?.trimEnd().endsWith('|')) {
      const next = (lines[index + 1] ?? '').trim()
      if (ROW_TALLY.test(next) || ROW_TALLY_ALT.test(next)) break
    }
    if (trimmed.startsWith('|')) logical.push(line)
    else if (logical.length > 0) logical[logical.length - 1] += '\n' + line
    else break
  }

  let ragged = false
  let truncatedCells = 0
  const rows = logical.map((line): ParsedCell[] => {
    const cells = splitTableLine(line).map(raw => {
      const decoded = decodeCell(raw)
      if (decoded.truncated) truncatedCells += 1
      return decoded.cell
    })
    if (cells.length !== header.length) ragged = true
    return cells
  })

  return {
    header,
    rows,
    rowCount: tally?.rowCount ?? rows.length,
    serverMs: tally?.serverMs ?? null,
    ragged,
    truncatedCells,
    affectedRows: null,
    messages,
  }
}
