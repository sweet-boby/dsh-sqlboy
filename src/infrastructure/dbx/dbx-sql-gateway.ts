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
  DescribeTableCommand, ExecuteCommand, GatewayResult, ListTablesCommand, SqlGateway, ToolInvoker,
} from '../../application/ports.js'
import { GatewayError } from '../../application/ports.js'
import type { ColumnMeta } from '../../domain/column-meta.js'
import type { ConnectionTarget, ResultCell } from '../../domain/result-set.js'
import { parseTableList } from '../../domain/table-meta.js'
import type { TableInfo } from '../../domain/table-meta.js'
import { columnIndex, parseToolText, type ParsedTable } from './markdown-table.js'

/** Construction options for the DBX gateway. */
export interface DbxGatewayOptions {
  /** Invoker over the Host tool registry. */
  readonly invoker: ToolInvoker
  /** mcp-client namespace declared for the DBX server in the profile. */
  readonly serverName: string
}

/** Widest cell window DBX accepts; long values survive this far. */
const CELL_CHAR_LIMIT = 4000

/** Build a DBX gateway. */
export class DbxSqlGateway implements SqlGateway {
  constructor(private readonly options: DbxGatewayOptions) {}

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
    const outcome = await this.options.invoker.call({
      name: this.toolName('dbx_describe_table'),
      arguments: args,
      signal,
    })
    if (!outcome.ok) throw new GatewayError(outcome.code, outcome.detail)
    return parseColumns(parseToolText(outcome.text), command.table.qualified)
  }

  /** Read the server's CREATE definition on supported engines, or null otherwise. */
  async readTableDdl(command: DescribeTableCommand, signal: AbortSignal): Promise<{ text: string; truncated: boolean } | null> {
    const targets = await this.listConnections(signal)
    const engine = targets.find(target => target.id === command.connectionId)?.type.toLowerCase()
    if (engine === undefined || !['mysql', 'mariadb', 'starrocks', 'doris', 'tidb', 'clickhouse'].includes(engine)) return null
    signal.throwIfAborted()
    const identifier = '`' + command.table.table.replaceAll('`', '``') + '`'
    const args: Record<string, unknown> = {
      connection_id: command.connectionId, sql: 'SHOW CREATE TABLE ' + identifier,
      max_rows: 1, cell_char_limit: CELL_CHAR_LIMIT,
    }
    const database = command.table.schema ?? command.database
    if (database !== null) args.database = database
    const outcome = await this.options.invoker.call({ name: this.toolName('dbx_execute_query'), arguments: args, signal })
    if (!outcome.ok) throw new GatewayError(outcome.code, outcome.detail)
    const ddl = parseTableDdl(outcome.text)
    if (ddl === null) throw new GatewayError('gateway-error', '')
    return ddl
  }

  /** @inheritdoc */
  async listTables(command: ListTablesCommand, signal: AbortSignal): Promise<TableInfo[]> {
    if (command.connectionId.length === 0) return []
    const args: Record<string, unknown> = { connection_id: command.connectionId }
    if (command.database !== null) args.database = command.database
    const outcome = await this.options.invoker.call({
      name: this.toolName('dbx_list_tables'),
      arguments: args,
      signal,
    })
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

  /** @inheritdoc */
  async listConnections(signal: AbortSignal): Promise<ConnectionTarget[]> {
    const outcome = await this.options.invoker.call({
      name: this.toolName('dbx_list_connections'),
      arguments: {},
      signal,
    })
    if (!outcome.ok) throw new GatewayError(outcome.code, outcome.detail)
    const table = parseToolText(outcome.text)
    if (table === null || table.header.length === 0) return []
    const id = columnIndex(table.header, 'id')
    const name = columnIndex(table.header, 'name')
    const type = columnIndex(table.header, 'type')
    const host = columnIndex(table.header, 'host')
    const port = columnIndex(table.header, 'port')
    const database = columnIndex(table.header, 'database')
    return table.rows.map(row => ({
      id: cellAt(row, id),
      name: cellAt(row, name),
      type: cellAt(row, type),
      host: emptyToNull(cellAt(row, host)),
      port: emptyToNull(cellAt(row, port)),
      database: emptyToNull(cellAt(row, database)),
    }))
  }

  /** @inheritdoc */
  async listDatabases(connectionId: string, signal: AbortSignal): Promise<string[]> {
    if (connectionId.length === 0) return []
    const outcome = await this.options.invoker.call({
      name: this.toolName('dbx_list_databases'),
      arguments: { connection_id: connectionId },
      signal,
    })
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
    const outcome = await this.options.invoker.call({
      name: this.toolName('dbx_execute_query'),
      arguments: args,
      signal,
    })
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

/** Read the sole SHOW CREATE row; capture the final cell without splitting pipes inside SQL. */
export function parseTableDdl(text: string): { text: string; truncated: boolean } | null {
  const match = /^\|[^\n]*\|[ \t]*\r?\n\|[ :|\t-]+\|[ \t]*\r?\n\|[ \t]*(?:(?:[^|\n]+)\|[ \t]*)?(CREATE\s+[\s\S]*?)\s*\|[ \t]*\r?\n(?:\s*\.\.\. [^\n]*\n)?\s*(?:\(1 rows?, [\d.]+ms\)|1 row\(s\)|$)/im.exec(text)
  const ddl = match?.[1]?.trimEnd()
  if (!ddl) return null
  const marker = /\s*\[chars \d+\.\.\d+; next cell_char_offset=\d+\]$/.exec(ddl)
  return { text: marker === null ? ddl : ddl.slice(0, marker.index), truncated: marker !== null }
}
