/**
 * Database gateway over the DBX MCP server.
 *
 * DBX answers every tool with Markdown text, so this adapter owns the whole
 * translation: tool arguments in, {@link GatewayResult} out. A future direct
 * driver adapter implements the same {@link SqlGateway} port and returns typed
 * cells instead of parsed text; nothing above this file changes.
 *
 * @module dsh-sqlboy/infrastructure/dbx/dbx-sql-gateway
 */

import type {
  DescribeTableCommand, ExecuteCommand, GatewayResult, ListTablesCommand, SqlGateway, ToolCallOutcome, ToolInvoker,
} from '../../application/ports.js'
import { GatewayError } from '../../application/ports.js'
import type { ColumnMeta } from '../../domain/column-meta.js'
import type { ConnectionTarget, ResultCell } from '../../domain/result-set.js'
import { classifySql, isReadOnlyKind } from '../../domain/statement.js'
import { parseTableList } from '../../domain/table-meta.js'
import type { TableInfo } from '../../domain/table-meta.js'
import { columnIndex, parseToolText, type ParsedTable } from './markdown-table.js'

/** Construction options for the DBX gateway. */
export interface DbxGatewayOptions {
  /** Invoker over the Host tool registry. */
  readonly invoker: ToolInvoker
  /** mcp-client namespace declared for the DBX server in the profile. */
  readonly serverName: string
  /** Delay before one automatic retry on a transient transport error. */
  readonly retryDelayMs?: number
}

/** Widest cell window DBX accepts; long values survive this far. */
const CELL_CHAR_LIMIT = 4000
/** Maximum continuation chunks stitched for a single SHOW CREATE TABLE response. */
const MAX_DDL_CHUNKS = 8
/** How long cached connection-to-engine facts stay fresh. */
const ENGINE_CACHE_TTL_MS = 5 * 60 * 1000
/** Default pause before retrying a transient connection reset. */
const DEFAULT_RETRY_DELAY_MS = 150

/** Engines supporting MySQL-family SHOW CREATE TABLE syntax. */
const SHOW_CREATE_ENGINES = new Set(['mysql', 'mariadb', 'starrocks', 'doris', 'tidb', 'clickhouse'])

/** Transport-level failures where a single retry on a read-only call is safe. */
const TRANSIENT_ERROR = /(?:econnreset|epipe|broken pipe|socket hang up|connection closed|connection lost|server has gone away|transport closed|not connected|mcp error -32000|eof|connection refused)/i

/** Build a DBX gateway. */
export class DbxSqlGateway implements SqlGateway {
  private readonly engineCache = new Map<string, { engine: string; cachedAt: number }>()
  private readonly retryDelayMs: number

  constructor(private readonly options: DbxGatewayOptions) {
    this.retryDelayMs = options.retryDelayMs ?? DEFAULT_RETRY_DELAY_MS
  }

  /** @inheritdoc */
  async describeTable(command: DescribeTableCommand, signal: AbortSignal): Promise<ColumnMeta[]> {
    const args: Record<string, unknown> = {
      connection_id: command.connectionId,
      table: command.table.table,
    }
    // A schema-qualified reference names its own database; otherwise the
    // database the statement ran in decides which catalog to read.
    const database = command.table.schema ?? command.database
    if (database !== null) args.database = database
    const outcome = await this.callWithRetry('dbx_describe_table', args, signal, true)
    if (!outcome.ok) throw new GatewayError(outcome.code, outcome.detail)
    return parseColumns(parseToolText(outcome.text), command.table.qualified)
  }

  /** Read the server's CREATE definition on supported engines, stitching truncated chunks when needed. */
  async readTableDdl(command: DescribeTableCommand, signal: AbortSignal): Promise<{ text: string; truncated: boolean } | null> {
    const engine = await this.engineFor(command.connectionId, signal)
    if (engine === null || !SHOW_CREATE_ENGINES.has(engine)) return null
    signal.throwIfAborted()
    const identifier = '`' + command.table.table.replaceAll('`', '``') + '`'
    const database = command.table.schema ?? command.database
    const baseArgs: Record<string, unknown> = {
      connection_id: command.connectionId,
      sql: 'SHOW CREATE TABLE ' + identifier,
      max_rows: 1,
      cell_char_limit: CELL_CHAR_LIMIT,
    }
    if (database !== null) baseArgs.database = database
    const firstOutcome = await this.callWithRetry('dbx_execute_query', baseArgs, signal, true)
    if (!firstOutcome.ok) throw new GatewayError(firstOutcome.code, firstOutcome.detail)
    const firstChunk = parseTableDdlChunk(firstOutcome.text)
    if (firstChunk === null) throw new GatewayError('gateway-error', '')
    let text = firstChunk.text
    let nextOffset = firstChunk.nextOffset
    for (let chunk = 1; chunk < MAX_DDL_CHUNKS && nextOffset !== null; chunk += 1) {
      signal.throwIfAborted()
      const nextOutcome = await this.callWithRetry('dbx_execute_query', {
        ...baseArgs,
        cell_char_offset: nextOffset,
      }, signal, true)
      if (!nextOutcome.ok) break
      const piece = parseContinuationCell(nextOutcome.text)
      if (piece === null || piece.text.length === 0) break
      text += piece.text
      nextOffset = piece.nextOffset
    }
    return { text, truncated: nextOffset !== null }
  }

  /** Hand off a SQL query to the running DBX desktop UI. */
  async executeAndShow(
    command: { readonly sql: string; readonly connectionId: string; readonly database: string | null },
    signal: AbortSignal,
  ): Promise<string> {
    const args: Record<string, unknown> = {
      connection_id: command.connectionId,
      sql: command.sql,
    }
    if (command.database !== null) args.database = command.database
    const outcome = await this.options.invoker.call({
      name: this.toolName('dbx_execute_and_show'),
      arguments: args,
      signal,
    })
    if (!outcome.ok) throw new GatewayError(outcome.code, outcome.detail)
    return outcome.text
  }

  /** Open a table inside the running DBX desktop UI. */
  async openTable(command: DescribeTableCommand, signal: AbortSignal): Promise<string> {
    const args: Record<string, unknown> = {
      connection_id: command.connectionId,
      table: command.table.table,
    }
    const database = command.table.schema ?? command.database
    if (database !== null) args.database = database
    const outcome = await this.options.invoker.call({
      name: this.toolName('dbx_open_table'),
      arguments: args,
      signal,
    })
    if (!outcome.ok) throw new GatewayError(outcome.code, outcome.detail)
    return outcome.text
  }

  /** @inheritdoc */
  async listTables(command: ListTablesCommand, signal: AbortSignal): Promise<TableInfo[]> {
    if (command.connectionId.length === 0) return []
    const args: Record<string, unknown> = { connection_id: command.connectionId }
    if (command.database !== null) args.database = command.database
    const outcome = await this.callWithRetry('dbx_list_tables', args, signal, true)
    if (!outcome.ok) throw new GatewayError(outcome.code, outcome.detail)
    return parseTableList(outcome.text)
  }

  /**
   * Public tool name for one DBX tool. DBX names stay far below the 64-character
   * DeepSeek function-name budget, so the plain form is always the real name.
   * @param raw - the MCP server's own tool name.
   * @returns the Host tool name.
   */
  private toolName(raw: string): string {
    return 'mcp__' + this.options.serverName + '__' + raw
  }

  /** Look up a connection's engine from cache, refreshing once via listConnections on miss. */
  private async engineFor(connectionId: string, signal: AbortSignal): Promise<string | null> {
    const cached = this.engineCache.get(connectionId)
    if (cached !== undefined && Date.now() - cached.cachedAt < ENGINE_CACHE_TTL_MS) {
      return cached.engine
    }
    const targets = await this.listConnections(signal)
    return targets.find(target => target.id === connectionId)?.type.toLowerCase() ?? null
  }

  /**
   * Call a DBX MCP tool, retrying once after a short delay when an idempotent
   * read hits a transient connection reset or MCP reconnect blip.
   */
  private async callWithRetry(
    rawToolName: string,
    args: Record<string, unknown>,
    signal: AbortSignal,
    retryable: boolean,
  ): Promise<ToolCallOutcome> {
    const name = this.toolName(rawToolName)
    const first = await this.options.invoker.call({ name, arguments: args, signal })
    if (first.ok || !retryable || signal.aborted) return first
    if (first.code !== 'gateway-error' || !TRANSIENT_ERROR.test(first.detail)) return first
    await delay(this.retryDelayMs, signal)
    if (signal.aborted) return { ok: false, code: 'cancelled', detail: '' }
    return await this.options.invoker.call({ name, arguments: args, signal })
  }

  /** @inheritdoc */
  async listConnections(signal: AbortSignal): Promise<ConnectionTarget[]> {
    const outcome = await this.callWithRetry('dbx_list_connections', {}, signal, true)
    if (!outcome.ok) throw new GatewayError(outcome.code, outcome.detail)
    const table = parseToolText(outcome.text)
    if (table === null || table.header.length === 0) return []
    const id = columnIndex(table.header, 'id')
    const name = columnIndex(table.header, 'name')
    const type = columnIndex(table.header, 'type')
    const host = columnIndex(table.header, 'host')
    const port = columnIndex(table.header, 'port')
    const database = columnIndex(table.header, 'database')
    const now = Date.now()
    const targets = table.rows.map(row => ({
      id: cellAt(row, id),
      name: cellAt(row, name),
      type: cellAt(row, type),
      host: emptyToNull(cellAt(row, host)),
      port: emptyToNull(cellAt(row, port)),
      database: emptyToNull(cellAt(row, database)),
    }))
    this.engineCache.clear()
    for (const target of targets) {
      if (target.id.length > 0 && target.type.length > 0) {
        this.engineCache.set(target.id, { engine: target.type.toLowerCase(), cachedAt: now })
      }
    }
    return targets
  }

  /** @inheritdoc */
  async listDatabases(connectionId: string, signal: AbortSignal): Promise<string[]> {
    if (connectionId.length === 0) return []
    const outcome = await this.callWithRetry('dbx_list_databases', { connection_id: connectionId }, signal, true)
    if (!outcome.ok) throw new GatewayError(outcome.code, outcome.detail)
    const table = parseToolText(outcome.text)
    if (table !== null && table.header.length > 0) {
      const nameIndex = Math.max(columnIndex(table.header, 'database'), columnIndex(table.header, 'name'), 0)
      return table.rows.map(row => cellTextAt(row, nameIndex)).filter(name => name.length > 0)
    }
    // A list-shaped answer: drop the leading sentence and any heading line,
    // which the server closes with a colon in either width.
    return outcome.text
      .split('\n')
      .map(line => line.replace(/^\s*[-*]\s*/, '').trim())
      .filter(line => line.length > 0 && !/[:：]$/u.test(line))
  }

  /** @inheritdoc */
  async execute(command: ExecuteCommand, signal: AbortSignal): Promise<GatewayResult> {
    const args: Record<string, unknown> = {
      connection_id: command.connectionId,
      sql: command.sql,
      max_rows: command.maxRows,
      cell_char_limit: CELL_CHAR_LIMIT,
    }
    if (command.database !== null) args.database = command.database
    const retryable = isReadOnlyKind(classifySql(command.sql).kind)
    const outcome = await this.callWithRetry('dbx_execute_query', args, signal, retryable)
    if (!outcome.ok) throw new GatewayError(outcome.code, outcome.detail)
    const table = parseToolText(outcome.text)
    if (table === null) {
      return {
        columns: [],
        rows: [],
        rowCount: 0,
        affectedRows: null,
        truncated: false,
        ragged: false,
        truncatedCells: 0,
        messages: [],
      }
    }
    const rowCount = table.rowCount ?? table.rows.length
    const truncated = table.affectedRows === null && rowCount >= command.maxRows
    return {
      columns: table.header,
      rows: table.rows,
      rowCount,
      affectedRows: table.affectedRows,
      truncated,
      ragged: table.ragged,
      truncatedCells: table.truncatedCells,
      messages: table.messages,
    }
  }
}

/** Primary-key marker DBX appends to the column cell. */
const PRIMARY_MARKER = /\s*\((?:pk|primary(?: key)?)\)$/i

/** Cell truncation marker carrying the next character offset. */
const NEXT_OFFSET_MARKER = /\s*\[chars \d+\.\.\d+; next cell_char_offset=(\d+)\]$/

/**
 * Read a described table's columns.
 * @param table - the parsed describe response.
 * @param tableName - qualified table name the entries are stamped with.
 * @returns the columns, empty when the response is not a column list.
 */
export function parseColumns(table: ParsedTable | null, tableName: string): ColumnMeta[] {
  if (table === null || table.header.length < 2) return []
  const nameIndex = Math.max(columnIndex(table.header, 'column'), columnIndex(table.header, 'name'), 0)
  const typeIndex = columnIndex(table.header, 'type')
  const nullableIndex = columnIndex(table.header, 'nullable')
  const defaultIndex = columnIndex(table.header, 'default')
  const commentIndex = columnIndex(table.header, 'comment')
  const columns: ColumnMeta[] = []
  for (const row of table.rows) {
    const raw = cellAt(row, nameIndex)
    if (raw.length === 0) continue
    const primaryKey = PRIMARY_MARKER.test(raw)
    const name = primaryKey ? raw.replace(PRIMARY_MARKER, '') : raw
    const nullable = cellAt(row, nullableIndex)
    columns.push({
      name,
      type: cellAt(row, typeIndex),
      nullable: nullable === 'YES' ? true : nullable === 'NO' ? false : null,
      defaultValue: emptyToNull(cellAt(row, defaultIndex)),
      comment: cellAt(row, commentIndex),
      primaryKey,
      table: tableName,
    })
  }
  return columns
}

/** Read one cell's text, tolerating rows the server rendered short. */
function cellTextAt(row: readonly ResultCell[], index: number): string {
  if (index < 0) return ''
  return row[index]?.text ?? ''
}

/** Read one cell, tolerating rows the server rendered short. */
function cellAt(row: readonly ResultCell[], index: number): string {
  return cellTextAt(row, index)
}

/** An empty cell means "not reported" for connection metadata. */
function emptyToNull(value: string): string | null {
  return value.length === 0 || value === 'NULL' ? null : value
}

/** Abort-aware timer used between transient retries. */
function delay(ms: number, signal: AbortSignal): Promise<void> {
  if (ms <= 0 || signal.aborted) return Promise.resolve()
  return new Promise(resolve => {
    const onAbort = (): void => {
      clearTimeout(timer)
      resolve()
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    signal.addEventListener('abort', onAbort, { once: true })
  })
}

/** Read the sole SHOW CREATE row with its optional next cell_char_offset. */
function parseTableDdlChunk(text: string): { text: string; nextOffset: number | null } | null {
  const match = /^\|[^\n]*\|[ \t]*\r?\n\|[ :|\t-]+\|[ \t]*\r?\n\|[ \t]*(?:(?:[^|\n]+)\|[ \t]*)?(CREATE\s+[\s\S]*?)\s*\|[ \t]*\r?\n(?:\s*\.\.\. [^\n]*\n)?\s*(?:\(1 rows?, [\d.]+ms\)|1 row\(s\)|$)/im.exec(text)
  const ddl = match?.[1]?.trimEnd()
  if (!ddl) return null
  const marker = NEXT_OFFSET_MARKER.exec(ddl)
  return {
    text: marker === null ? ddl : ddl.slice(0, marker.index),
    nextOffset: marker === null ? null : Number(marker[1]),
  }
}

/** Read a continuation chunk of SHOW CREATE TABLE starting at a non-zero offset. */
function parseContinuationCell(text: string): { text: string; nextOffset: number | null } | null {
  const match = /^\|[^\n]*\|[ \t]*\r?\n\|[ :|\t-]+\|[ \t]*\r?\n\|[ \t]*(?:[^|\n]*\|[ \t]*)?([\s\S]*?)\s*\|[ \t]*\r?\n(?:\s*\.\.\. [^\n]*\n)?\s*(?:\(1 rows?, [\d.]+ms\)|1 row\(s\)|$)/im.exec(text)
  const piece = match?.[1]
  if (piece === undefined) return null
  const marker = NEXT_OFFSET_MARKER.exec(piece)
  return {
    text: marker === null ? piece.trimEnd() : piece.slice(0, marker.index),
    nextOffset: marker === null ? null : Number(marker[1]),
  }
}

/** Read the sole SHOW CREATE row; capture the final cell without splitting pipes inside SQL. */
export function parseTableDdl(text: string): { text: string; truncated: boolean } | null {
  const chunk = parseTableDdlChunk(text)
  if (chunk === null) return null
  return { text: chunk.text, truncated: chunk.nextOffset !== null }
}
