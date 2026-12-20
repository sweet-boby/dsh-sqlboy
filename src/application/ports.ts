/**
 * Ports the application layer needs from the outside world. Implemented by
 * infrastructure adapters, so the use cases here stay free of cordis, HTTP and
 * MCP vocabulary.
 *
 * @module dsh-sqlboy/application/ports
 */

import type { ColumnMeta } from '../domain/column-meta.js'
import type { ConnectionTarget, SqlFailureCode } from '../domain/result-set.js'
import type { TableRef } from '../domain/sql-table.js'
import type { TableInfo } from '../domain/table-meta.js'

/** One tool invocation: a registered Host tool name plus lossless JSON arguments. */
export interface ToolCallRequest {
  /** Public tool name, for example mcp__dbx__dbx_execute_query. */
  readonly name: string
  /** Arguments passed to the tool. */
  readonly arguments: Record<string, unknown>
  /** Cancellation owned by the caller of the HTTP request. */
  readonly signal: AbortSignal
}

/** The text projection of one tool call. */
export type ToolCallOutcome =
  | { readonly ok: true; readonly text: string }
  | { readonly ok: false; readonly code: SqlFailureCode; readonly detail: string }

/** DSH tool registry seen as a call-by-name function. */
export interface ToolInvoker {
  /**
   * Invoke one registered tool.
   * @param request - tool name, arguments, and cancellation.
   * @returns the tool's text content, or a classified failure.
   */
  call(request: ToolCallRequest): Promise<ToolCallOutcome>
}

/** Everything a gateway needs to run one code block. */
export interface ExecuteCommand {
  /** Normalized SQL source. */
  readonly sql: string
  /** Target connection id. */
  readonly connectionId: string
  /** Database to select, or null to use the connection default. */
  readonly database: string | null
  /** Row ceiling for this run. */
  readonly maxRows: number
  /** Optional SLS time-range expression. */
  readonly timeRange?: string | null | undefined
  /** Optional SLS log topic filter. */
  readonly topic?: string | null | undefined
  /** Optional SLS Dedicated SQL flag. */
  readonly powerSql?: boolean | null | undefined
}

/** One table listing: which connection, which database. */
export interface ListTablesCommand {
  /** Target connection id. */
  readonly connectionId: string
  /** Database to list, or null for the connection default. */
  readonly database: string | null
}

/** One catalog lookup: which table, on which connection. */
export interface DescribeTableCommand {
  /** Target connection id. */
  readonly connectionId: string
  /** Database to resolve the table in, or null for the connection default. */
  readonly database: string | null
  /** Table to describe; a qualified reference carries its own schema. */
  readonly table: TableRef
}

/** A gateway result before the application layer stamps timing onto it. */
export interface GatewayResult {
  readonly columns: readonly string[]
  readonly rows: readonly (readonly { readonly text: string; readonly isNull: boolean }[])[]
  readonly rowCount: number
  readonly affectedRows: number | null
  readonly truncated: boolean
  /** At least one row's cell count differed from the column count. */
  readonly ragged: boolean
  /** Cells the transport cut at its character window. */
  readonly truncatedCells: number
  readonly messages: readonly string[]
  /** Column metadata returned directly by the gateway (e.g. SLS SQL column types). */
  readonly columnMeta?: readonly ColumnMeta[] | undefined
}

/** The database port: whatever can list connections, list databases, and run SQL. */
export interface SqlGateway {
  /**
   * List targetable connections.
   * @param signal - caller cancellation.
   * @returns the connections this deployment can reach.
   */
  listConnections(signal: AbortSignal): Promise<ConnectionTarget[]>
  /**
   * List databases on one connection.
   * @param connectionId - connection to inspect.
   * @param signal - caller cancellation.
   * @returns database names, empty when the transport cannot report them.
   */
  listDatabases(connectionId: string, signal: AbortSignal): Promise<string[]>
  /**
   * Run one statement batch.
   * @param command - SQL, target, and row ceiling.
   * @param signal - caller cancellation.
   * @returns the parsed result rows.
   */
  execute(command: ExecuteCommand, signal: AbortSignal): Promise<GatewayResult>
  /**
   * List the tables of one database.
   * @param command - connection and database to list.
   * @param signal - caller cancellation.
   * @returns the tables the catalog reports.
   */
  listTables(command: ListTablesCommand, signal: AbortSignal): Promise<TableInfo[]>
  /**
   * Describe one table's columns from the catalog.
   * @param command - table and target connection.
   * @param signal - caller cancellation.
   * @returns the columns, empty when the transport cannot describe the table.
   */
  describeTable(command: DescribeTableCommand, signal: AbortSignal): Promise<ColumnMeta[]>
}

/** A gateway failure carrying verbatim external text, never composed copy. */
export class GatewayError extends Error {
  /**
   * @param code - failure class the card localizes.
   * @param message - text from outside this plugin.
   */
  constructor(readonly code: SqlFailureCode, message: string) {
    super(message)
    this.name = 'GatewayError'
  }
}
