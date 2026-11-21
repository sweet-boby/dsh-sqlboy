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

import type { ExecuteCommand, GatewayResult, SqlGateway, ToolInvoker } from '../../application/ports.js'
import { GatewayError } from '../../application/ports.js'
import type { ConnectionTarget, ResultCell } from '../../domain/result-set.js'
import { columnIndex, parseToolText } from './markdown-table.js'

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
