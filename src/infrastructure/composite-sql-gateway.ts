/**
 * Composite gateway routing each request to either DBX MCP or the Aliyun SLS
 * CLI gateway based on the `sls:` connection-id prefix.
 *
 * Connection discovery tolerates partial failure so an offline DBX never blocks
 * SLS log queries and a missing `aliyun` binary never blocks DBX SQL queries.
 *
 * @module dsh-sqlboy/infrastructure/composite-sql-gateway
 */

import type {
  DescribeTableCommand, ExecuteCommand, GatewayResult, ListTablesCommand, SqlGateway,
} from '../application/ports.js'
import { GatewayError } from '../application/ports.js'
import type { ColumnMeta } from '../domain/column-meta.js'
import type { ConnectionTarget } from '../domain/result-set.js'
import { isSlsConnectionId } from '../domain/sls-query.js'
import type { TableInfo } from '../domain/table-meta.js'
import type { DbxSqlGateway } from './dbx/dbx-sql-gateway.js'
import type { SlsSqlGateway } from './sls/sls-sql-gateway.js'

/** Gateways composed under {@link CompositeSqlGateway}. */
export interface CompositeGatewayOptions {
  /** DBX MCP gateway handling non-SLS connections. */
  readonly dbx: DbxSqlGateway
  /** Optional Aliyun SLS CLI gateway, null when disabled. */
  readonly sls: SlsSqlGateway | null
}

/** Routes `sls:` targets to SLS and everything else to DBX. */
export class CompositeSqlGateway implements SqlGateway {
  constructor(private readonly options: CompositeGatewayOptions) {}

  private requireSls(): SlsSqlGateway {
    if (this.options.sls === null) throw new GatewayError('tool-unavailable', 'aliyun')
    return this.options.sls
  }

  /** @inheritdoc */
  async listConnections(signal: AbortSignal): Promise<ConnectionTarget[]> {
    if (this.options.sls === null) return await this.options.dbx.listConnections(signal)
    const [dbxResult, slsResult] = await Promise.allSettled([
      this.options.dbx.listConnections(signal),
      this.options.sls.listConnections(signal),
    ])
    if (dbxResult.status === 'fulfilled' && slsResult.status === 'fulfilled') {
      return [...dbxResult.value, ...slsResult.value]
    }
    if (dbxResult.status === 'fulfilled') return dbxResult.value
    if (slsResult.status === 'fulfilled') return slsResult.value
    throw dbxResult.reason
  }

  /** @inheritdoc */
  listDatabases(connectionId: string, signal: AbortSignal): Promise<string[]> {
    return isSlsConnectionId(connectionId)
      ? this.requireSls().listDatabases(connectionId, signal)
      : this.options.dbx.listDatabases(connectionId, signal)
  }

  /** @inheritdoc */
  execute(command: ExecuteCommand, signal: AbortSignal): Promise<GatewayResult> {
    return isSlsConnectionId(command.connectionId)
      ? this.requireSls().execute(command, signal)
      : this.options.dbx.execute(command, signal)
  }

  /** @inheritdoc */
  listTables(command: ListTablesCommand, signal: AbortSignal): Promise<TableInfo[]> {
    return isSlsConnectionId(command.connectionId)
      ? this.requireSls().listTables(command, signal)
      : this.options.dbx.listTables(command, signal)
  }

  /** @inheritdoc */
  describeTable(command: DescribeTableCommand, signal: AbortSignal): Promise<ColumnMeta[]> {
    return isSlsConnectionId(command.connectionId)
      ? this.requireSls().describeTable(command, signal)
      : this.options.dbx.describeTable(command, signal)
  }

  /** Read CREATE DDL for DBX tables; returns null for SLS logstores. */
  readTableDdl(command: DescribeTableCommand, signal: AbortSignal): Promise<{ text: string; truncated: boolean } | null> {
    return isSlsConnectionId(command.connectionId)
      ? this.requireSls().readTableDdl(command, signal)
      : this.options.dbx.readTableDdl(command, signal)
  }

  /** Hand off a SQL query to DBX desktop (unsupported for SLS). */
  executeAndShow(
    command: { readonly sql: string; readonly connectionId: string; readonly database: string | null },
    signal: AbortSignal,
  ): Promise<string> {
    if (isSlsConnectionId(command.connectionId)) {
      return Promise.reject(new GatewayError('tool-unavailable', 'dbx'))
    }
    return this.options.dbx.executeAndShow(command, signal)
  }

  /** Open a table in DBX desktop (unsupported for SLS). */
  openTable(command: DescribeTableCommand, signal: AbortSignal): Promise<string> {
    if (isSlsConnectionId(command.connectionId)) {
      return Promise.reject(new GatewayError('tool-unavailable', 'dbx'))
    }
    return this.options.dbx.openTable(command, signal)
  }
}
