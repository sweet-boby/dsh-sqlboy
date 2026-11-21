/**
 * The HTTP contract between this plugin's Host half and its browser half.
 * Types only: both halves import this module, so a field cannot drift between
 * the producer and the consumer.
 *
 * @module dsh-sqlboy/wire
 */

import type { ColumnMeta } from './domain/column-meta.js'
import type { ConnectionTarget, ResultSet, SqlFailure } from './domain/result-set.js'

/** Path the browser reads runner facts and its request token from. */
export const CONFIG_PATH = '/dsh-sqlboy/config.json'
/** Path that lists targetable connections. */
export const CONNECTIONS_PATH = '/dsh-sqlboy/connections'
/** Path that lists databases on one connection. */
export const DATABASES_PATH = '/dsh-sqlboy/databases'
/** Path that runs one SQL code block. */
export const EXECUTE_PATH = '/dsh-sqlboy/execute'
/** Path that describes the columns of a statement's tables. */
export const COLUMNS_PATH = '/dsh-sqlboy/columns'
/** Header carrying the per-boot request token. */
export const TOKEN_HEADER = 'x-dsh-sqlboy-token'

/** Bootstrap facts the card needs before it can offer a run. */
export interface RunnerConfig {
  /** Per-boot token every authorized request must carry. */
  readonly token: string
  /** MCP server namespace the Host half calls. */
  readonly serverName: string
  /** Whether only read statements run. */
  readonly readOnly: boolean
  /** Rows requested when the card does not choose. */
  readonly maxRows: number
  /** Highest row ceiling the card may request. */
  readonly maxRowsCeiling: number
  /** Statements allowed in one code block. */
  readonly maxStatements: number
  /** Whether result headers may be enriched from the catalog. */
  readonly columnMetadata: boolean
  /** Connection preselected in the card, when configured. */
  readonly defaultConnectionId: string | null
  /** Database preselected in the card, when configured. */
  readonly defaultDatabase: string | null
}

/** Connections response. */
export type ConnectionsPayload =
  | { readonly ok: true; readonly targets: readonly ConnectionTarget[] }
  | { readonly ok: false; readonly failure: SqlFailure }

/** Databases response. */
export type DatabasesPayload =
  | { readonly ok: true; readonly databases: readonly string[] }
  | { readonly ok: false; readonly failure: SqlFailure }

/** Execute response. */
export type ExecutePayload =
  | { readonly ok: true; readonly result: ResultSet }
  | { readonly ok: false; readonly failure: SqlFailure }

/** Columns response. */
export type ColumnsPayload =
  | {
    readonly ok: true
    readonly columns: readonly ColumnMeta[]
    /** Tables the statement named, so an empty answer can be explained. */
    readonly attempted: number
    /** Verbatim text from each table the catalog could not describe. */
    readonly failures: readonly string[]
  }
  | { readonly ok: false; readonly failure: SqlFailure }

/** Columns request body. */
export interface ColumnsRequestBody {
  /** Source that was executed, used to find the tables it names. */
  readonly sql: string
  /** Connection the source ran on. */
  readonly connectionId: string
  /** Database the source ran in, or null for the connection default. */
  readonly database: string | null
}

/** Execute request body. */
export interface ExecuteRequestBody {
  /** SQL source from the code block. */
  readonly sql: string
  /** Target connection id. */
  readonly connectionId: string
  /** Database to select, or null for the connection default. */
  readonly database: string | null
  /** Row ceiling chosen by the card, or null for the runner default. */
  readonly maxRows: number | null
}
