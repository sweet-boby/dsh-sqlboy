/**
 * The catalog facts a completion list is built from: which tables a database
 * has, and which columns a table has.
 *
 * Both are best-effort. A missing listing only costs the completion list its
 * table names; a missing column list only costs one table its columns.
 *
 * @module dsh-sqlboy/application/describe-schema
 */

import type { SqlGateway } from './ports.js'
import { GatewayError } from './ports.js'
import type { ColumnMeta } from '../domain/column-meta.js'
import { parseReference } from '../domain/sql-table.js'
import type { TableInfo } from '../domain/table-meta.js'

/** How far catalog reads may go. */
export interface DescribeSchemaPolicy {
  /** Whether the catalog may be read at all. */
  readonly enabled: boolean
  /** Tables described per request. */
  readonly maxTables: number
}

/** One completion request: either the database's tables, or some tables' columns. */
export interface SchemaCommand {
  /** Target connection id. */
  readonly connectionId: string
  /** Database to read, or null for the connection default. */
  readonly database: string | null
  /** Tables to describe; empty asks for the table listing instead. */
  readonly tables: readonly string[]
}

/** What the catalog could answer. */
export interface SchemaOutcome {
  /** Tables of the database, when the listing was asked for. */
  readonly tables: readonly TableInfo[]
  /** Columns found, one entry per column, carrying its own table name. */
  readonly columns: readonly ColumnMeta[]
  /** Verbatim text from each lookup that failed. */
  readonly failures: readonly string[]
}

/** Catalog reads for the completion list. */
export class DescribeSchema {
  /**
   * @param gateway - the database port.
   * @param policy - enablement and bounds.
   */
  constructor(private readonly gateway: SqlGateway, private readonly policy: DescribeSchemaPolicy) {}

  /**
   * Read the requested catalog facts.
   * @param command - target and what to list or describe.
   * @param signal - cancellation owned by the HTTP request.
   * @returns whatever the catalog could answer, plus why it could not.
   */
  async run(command: SchemaCommand, signal: AbortSignal): Promise<SchemaOutcome> {
    if (!this.policy.enabled || command.connectionId.length === 0) {
      return { tables: [], columns: [], failures: [] }
    }
    if (command.tables.length === 0) {
      try {
        const tables = await this.gateway.listTables(
          { connectionId: command.connectionId, database: command.database },
          signal,
        )
        return { tables, columns: [], failures: [] }
      } catch (error) {
        if (signal.aborted) return { tables: [], columns: [], failures: [] }
        return { tables: [], columns: [], failures: [messageOf(error)] }
      }
    }
    const columns: ColumnMeta[] = []
    const failures: string[] = []
    const seen = new Set<string>()
    for (const raw of command.tables.slice(0, this.policy.maxTables)) {
      const table = parseReference(raw)
      if (table === null || seen.has(table.qualified.toLowerCase())) continue
      seen.add(table.qualified.toLowerCase())
      try {
        const described = await this.gateway.describeTable(
          { connectionId: command.connectionId, database: command.database, table },
          signal,
        )
        if (described.length === 0) failures.push(table.qualified + ': no such table')
        columns.push(...described)
      } catch (error) {
        if (signal.aborted) break
        failures.push(table.qualified + ': ' + messageOf(error))
      }
    }
    return { tables: [], columns, failures }
  }
}

/** One throwable as the text a reader can act on. */
function messageOf(error: unknown): string {
  if (error instanceof GatewayError) return error.message
  return error instanceof Error ? error.message : String(error)
}
