/**
 * Reads the text the DBX MCP server produces. Every DBX tool answers with
 * Markdown, so this module is the only place that knows the wire spelling:
 * a pipe table whose cells escape '|' as '\|' and fold newlines to spaces,
 * an optional trailing "N row(s)" tally, and an optional "Server messages:"
 * list.
 *
 * @module dsh-sqlboy/infrastructure/dbx/markdown-table
 */

/** A parsed pipe table. */
export interface MarkdownTable {
  /** Header cells, in order. */
  readonly header: readonly string[]
  /** Body rows; each carries one cell per header. */
  readonly rows: readonly (readonly string[])[]
}

/**
 * Split one table line into cells, honoring the escaped pipe.
 * @param line - one line starting and ending with a pipe.
 * @returns trimmed, unescaped cells.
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

/** Whether a line is the table's separator row (| --- | --- |). */
function isSeparator(line: string): boolean {
  return /^\|?[\s:-]*(\|[\s:-]*)+\|?$/.test(line.trim()) && line.includes('-')
}

/**
 * Parse the first pipe table in a response.
 * @param text - the whole tool response.
 * @returns the table, or null when the response carries no table.
 */
export function parseMarkdownTable(text: string): MarkdownTable | null {
  const lines = text.split('\n')
  const start = lines.findIndex(line => line.trim().startsWith('|'))
  if (start === -1) return null
  const block: string[] = []
  for (let index = start; index < lines.length; index += 1) {
    const line = lines[index]
    if (line === undefined || !line.trim().startsWith('|')) break
    block.push(line)
  }
  if (block.length === 0) return null
  const headerLine = block[0]
  if (headerLine === undefined) return null
  const header = splitTableLine(headerLine)
  const bodyStart = block.length > 1 && isSeparator(block[1] ?? '') ? 2 : 1
  const rows = block.slice(bodyStart).map(splitTableLine)
  return { header, rows }
}

/**
 * Read the row tally DBX appends to a result ("12 row(s)").
 * @param text - the whole tool response.
 * @returns the tally, or null when the response carries none.
 */
export function parseRowCount(text: string): number | null {
  const matches = [...text.matchAll(/^\s*(\d+)\s+row\(s\)\s*$/gm)]
  const last = matches.at(-1)
  if (last === undefined) return null
  return Number(last[1])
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
