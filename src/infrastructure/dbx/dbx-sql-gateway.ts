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
import { columnIndex, parseMarkdownTable, parseRowCount, parseServerMessages } from './markdown-table.js'

/** Construction options for the DBX gateway. */
export interface DbxGatewayOptions {
  /** Invoker over the Host tool registry. */
  readonly invoker: ToolInvoker
  /** mcp-client namespace declared for the DBX server in the profile. */
  readonly serverName: string
}

/** DBX renders SQL NULL as this literal; a genuine string 'NULL' is indistinguishable on this transport. */
const NULL_TEXT = 'NULL'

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
    const table = parseMarkdownTable(outcome.text)
    if (table === null) return []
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
    const table = parseMarkdownTable(outcome.text)
    if (table !== null) {
      const nameIndex = Math.max(columnIndex(table.header, 'database'), columnIndex(table.header, 'name'), 0)
      return table.rows.map(row => cellAt(row, nameIndex)).filter(name => name.length > 0)
    }
    return outcome.text
      .split('\n')
      .map(line => line.replace(/^\s*[-*]\s*/, '').trim())
      .filter(line => line.length > 0 && !line.endsWith(':'))
  }

  /** @inheritdoc */
  async execute(command: ExecuteCommand, signal: AbortSignal): Promise<GatewayResult> {
    const args: Record<string, unknown> = {
      connection_id: command.connectionId,
      sql: command.sql,
      max_rows: command.maxRows,
      // Ask for the widest cell window DBX allows so long values survive the
      // round trip; the card still truncates visually.
      cell_char_limit: 4000,
    }
    if (command.database !== null) args.database = command.database
    const outcome = await this.options.invoker.call({
      name: this.toolName('dbx_execute_query'),
      arguments: args,
      signal,
    })
    if (!outcome.ok) throw new GatewayError(outcome.code, outcome.detail)
    const messages = parseServerMessages(outcome.text)
    const table = parseMarkdownTable(outcome.text)
    if (table === null) {
      const affected = /Query executed\.\s*(\d+)\s+row\(s\) affected/i.exec(outcome.text)
      return {
        columns: [],
        rows: [],
        rowCount: 0,
        affectedRows: affected === null ? null : Number(affected[1]),
        truncated: false,
        messages,
      }
    }
    const rows = table.rows.map(row => table.header.map((_, index): ResultCell => {
      const text = cellAt(row, index)
      return { text, isNull: text === NULL_TEXT }
    }))
    const reported = parseRowCount(outcome.text)
    const rowCount = reported ?? rows.length
    return {
      columns: table.header,
      rows,
      rowCount,
      affectedRows: null,
      truncated: rowCount >= command.maxRows,
      messages,
    }
  }
}

/** Read one cell, tolerating rows the server rendered short. */
function cellAt(row: readonly string[], index: number): string {
  if (index < 0) return ''
  return row[index] ?? ''
}

/** An empty cell means "not reported" for connection metadata. */
function emptyToNull(value: string): string | null {
  return value.length === 0 || value === NULL_TEXT ? null : value
}
