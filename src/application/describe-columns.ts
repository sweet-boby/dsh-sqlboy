/**
 * Use case: what the catalog knows about the columns a result just returned.
 *
 * Result values travel as text, so type, comment, and nullability cannot come
 * from the row payload. This use case reads the tables the statement names and
 * merges their catalog entries by column name.
 *
 * Enrichment is best-effort by design: a table the catalog cannot describe, a
 * CTE name mistaken for a table, or a cancelled request all leave the headers
 * plain. It never fails a run whose rows already arrived.
 *
 * @module dsh-sqlboy/application/describe-columns
 */

import type { ColumnMeta } from '../domain/column-meta.js'
import { isSlsConnectionId } from '../domain/sls-query.js'
import { extractTableRefs, type TableRef } from '../domain/sql-table.js'
import { GatewayError, type SqlGateway } from './ports.js'

/** Which tables a lookup may read, and whether it runs at all. */
export interface DescribeColumnsPolicy {
  /** Whether headers are enriched at all. */
  readonly enabled: boolean
  /** Most tables one statement may name before the extra lookups stop paying. */
  readonly maxTables: number
}

/** What the card asks about. */
export interface DescribeColumnsCommand {
  /** Source that was just executed. */
  readonly sql: string
  /** Connection the source ran on. */
  readonly connectionId: string
  /** Database the source ran in, or null for the connection default. */
  readonly database: string | null
}

/** What one attempt at the catalog produced. */
export interface DescribeOutcome {
  /** Entries merged across the tables that answered. */
  readonly columns: readonly ColumnMeta[]
  /** Tables the statement named, up to the policy limit. */
  readonly attempted: number
  /** Verbatim text from each table the catalog could not describe. */
  readonly failures: readonly string[]
}

/** Column facts for one result, merged across the tables the statement named. */
export class DescribeColumns {
  /**
   * @param gateway - catalog port the lookups go through.
   * @param policy - whether to look anything up, and how many tables to try.
   */
  constructor(private readonly gateway: SqlGateway, private readonly policy: DescribeColumnsPolicy) {}

  /**
   * Look up every column the statement can name.
   * @param command - source, connection, and database.
   * @param signal - cancellation owned by the HTTP request.
   * @returns entries for the tables that answered, plus what did not.
   */
  async run(command: DescribeColumnsCommand, signal: AbortSignal): Promise<DescribeOutcome> {
    const empty: DescribeOutcome = { columns: [], attempted: 0, failures: [] }
    if (!this.policy.enabled || command.connectionId.length === 0) return empty
    if (isSlsConnectionId(command.connectionId)) {
      if (command.database === null || command.database.length === 0) return empty
      const table: TableRef = { schema: null, table: command.database, qualified: command.database }
      const described = await this.describe(command, table, signal)
      return {
        columns: described.columns,
        attempted: 1,
        failures: described.failure.length > 0 ? [described.failure] : [],
      }
    }
    const refs = extractTableRefs(command.sql, this.policy.maxTables)
    if (refs.length === 0) return empty
    const merged: ColumnMeta[] = []
    const seen = new Set<string>()
    const failures: string[] = []
    let attempted = 0
    for (const table of refs) {
      if (signal.aborted) break
      attempted += 1
      const described = await this.describe(command, table, signal)
      if (described.failure.length > 0) failures.push(described.failure)
      for (const column of described.columns) {
        // Keep columns from every joined table so table-qualified inline META
        // entries can resolve their exact table; first table still comes first.
        const key = column.table.toLowerCase() + '\u0000' + column.name.toLowerCase()
        if (seen.has(key)) continue
        seen.add(key)
        merged.push(column)
      }
    }
    return { columns: merged, attempted, failures }
  }

  /** Describe one table, reporting why it could not when it cannot. */
  private async describe(
    command: DescribeColumnsCommand,
    table: TableRef,
    signal: AbortSignal,
  ): Promise<{ readonly columns: readonly ColumnMeta[]; readonly failure: string }> {
    try {
      const columns = await this.gateway.describeTable(
        { connectionId: command.connectionId, database: command.database, table },
        signal,
      )
      return { columns, failure: columns.length === 0 ? table.qualified + ': no such table' : '' }
    } catch (error) {
      // A name the catalog does not know costs the header its type line, nothing more.
      if (error instanceof GatewayError) return { columns: [], failure: table.qualified + ': ' + error.message }
      return { columns: [], failure: table.qualified + ': ' + (error instanceof Error ? error.message : '') }
    }
  }
}
