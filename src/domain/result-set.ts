/**
 * The result of running one SQL code block, in the terms the card renders.
 * Transport-free: neither the MCP wire nor HTTP appears here.
 *
 * @module dsh-sqlboy/domain/result-set
 */

import type { ColumnMeta } from './column-meta.js'

/**
 * One rendered cell. Text is the only representation the DBX text transport
 * preserves, so the domain keeps nullness and nothing else.
 */
export interface ResultCell {
  /** Cell text as it will be shown and copied. */
  readonly text: string
  /** The source reported SQL NULL (rendered as the literal text NULL on the wire). */
  readonly isNull: boolean
}

/** A finished successful execution. */
export interface ResultSet {
  /** Column names in result order. */
  readonly columns: readonly string[]
  /** Row-major cell matrix; a row may carry more cells than there are columns. */
  readonly rows: readonly (readonly ResultCell[])[]
  /** Rows the connection reported for this response. */
  readonly rowCount: number
  /** Affected-row count for statements that return no result set. */
  readonly affectedRows: number | null
  /** The connection holds more rows than this execution asked for. */
  readonly truncated: boolean
  /** At least one row's cell count differed from the column count. */
  readonly ragged: boolean
  /** Cells the transport cut at its character window. */
  readonly truncatedCells: number
  /** Server messages (warnings, notices) attached to the response. */
  readonly messages: readonly string[]
  /** Column metadata returned directly by the gateway (e.g. SLS SQL column types). */
  readonly columnMeta?: readonly ColumnMeta[] | undefined
  /** Wall-clock round trip, measured by the application layer. */
  readonly elapsedMs: number
}

/**
 * Failure codes reported to the card. The card owns every sentence a user
 * reads; a code travels instead of a message so no English prose leaks out of
 * the Host half.
 */
export type SqlFailureCode =
  | 'empty-sql'
  | 'read-only-blocked'
  | 'too-many-statements'
  | 'tool-unavailable'
  | 'unauthorized'
  | 'auth-required'
  | 'permission-denied'
  | 'gateway-error'
  | 'cancelled'

/** A failed execution: a code the card localizes, plus verbatim external text. */
export interface SqlFailure {
  /** Failure class the card maps to localized copy. */
  readonly code: SqlFailureCode
  /**
   * Text copied verbatim from outside this plugin (a database driver error, a
   * tool name), or an empty string. This layer never composes a sentence.
   */
  readonly detail: string
}

/** The discriminated outcome of one run. */
export type ExecutionOutcome =
  | { readonly ok: true; readonly result: ResultSet }
  | { readonly ok: false; readonly failure: SqlFailure }

/** One database connection the runner can target. */
export interface ConnectionTarget {
  /** Stable connection id from DBX. */
  readonly id: string
  /** Human-readable connection name. */
  readonly name: string
  /** Database engine family, for example 'mysql'. */
  readonly type: string
  /** Host name the connection is configured for. */
  readonly host: string | null
  /** Port the connection is configured for. */
  readonly port: string | null
  /** Default database bound to the connection, when the transport reports one. */
  readonly database: string | null
  /** Optional human-readable description (e.g. SLS project description). */
  readonly description?: string | null | undefined
  /** Optional gateway origin of the target. */
  readonly source?: 'dbx' | 'sls' | 'dms' | undefined
  /** Optional environment label (e.g. 'product', 'dev'). */
  readonly env?: string | null | undefined
}
