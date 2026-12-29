/**
 * Composite gateway routing each request to DBX MCP, the Aliyun SLS CLI
 * gateway (`sls:` prefix), or the Aliyun DMS browser gateway (`dms:` prefix).
 *
 * Connection discovery tolerates partial failure so an offline gateway never
 * blocks queries against healthy ones.
 *
 * @module dsh-sqlboy/infrastructure/composite-sql-gateway
 */

import type {
  DescribeTableCommand, ExecuteCommand, GatewayResult, ListTablesCommand, SqlGateway,
} from '../application/ports.js'
import { GatewayError } from '../application/ports.js'
import type { ColumnMeta } from '../domain/column-meta.js'
import { isDmsConnectionId } from '../domain/dms-target.js'
import type { ConnectionTarget } from '../domain/result-set.js'
import { isSlsConnectionId } from '../domain/sls-query.js'
import type { TableInfo } from '../domain/table-meta.js'
import type { ConnectionWarning } from '../wire.js'
import type { DbxSqlGateway } from './dbx/dbx-sql-gateway.js'
import type { DmsSqlGateway } from './dms/dms-sql-gateway.js'
import type { SlsSqlGateway } from './sls/sls-sql-gateway.js'

/** Gateways composed under {@link CompositeSqlGateway}. */
export interface CompositeGatewayOptions {
  /** DBX MCP gateway handling non-SLS, non-DMS connections. */
  readonly dbx: DbxSqlGateway
  /** Optional Aliyun SLS CLI gateway, null when disabled. */
  readonly sls: SlsSqlGateway | null
  /** Optional Aliyun DMS browser gateway, null or omitted when disabled. */
  readonly dms?: DmsSqlGateway | null | undefined
}

/** Routes `sls:` targets to SLS, `dms:` targets to DMS, and everything else to DBX. */
export class CompositeSqlGateway implements SqlGateway {
  constructor(private readonly options: CompositeGatewayOptions) {}

  private requireSls(): SlsSqlGateway {
    if (this.options.sls === null) throw new GatewayError('tool-unavailable', 'aliyun')
    return this.options.sls
  }

  private requireDms(): DmsSqlGateway {
    if (this.options.dms === undefined || this.options.dms === null) {
      throw new GatewayError('tool-unavailable', 'dms')
    }
    return this.options.dms
  }

  /** @inheritdoc */
  async listConnections(signal: AbortSignal): Promise<ConnectionTarget[]> {
    return (await this.listConnectionsDetailed(signal)).targets
  }

  /**
   * List connections across all enabled gateways, returning partial-failure
   * warnings for any gateway that rejected while another succeeded.
   * @param signal - caller cancellation.
   * @returns merged connection targets and any non-fatal gateway warnings.
   */
  async listConnectionsDetailed(
    signal: AbortSignal,
  ): Promise<{ targets: ConnectionTarget[]; warnings: ConnectionWarning[] }> {
    const hasSls = this.options.sls !== null
    const hasDms = this.options.dms !== undefined && this.options.dms !== null
    if (!hasSls && !hasDms) {
      return { targets: await this.options.dbx.listConnections(signal), warnings: [] }
    }
    const entries: { readonly source: 'dbx' | 'sls' | 'dms'; readonly promise: Promise<ConnectionTarget[]> }[] = [
      { source: 'dbx', promise: this.options.dbx.listConnections(signal) },
    ]
    if (this.options.sls !== null) {
      entries.push({ source: 'sls', promise: this.options.sls.listConnections(signal) })
    }
    if (this.options.dms !== undefined && this.options.dms !== null) {
      entries.push({ source: 'dms', promise: this.options.dms.listConnections(signal) })
    }
    const results = await Promise.allSettled(entries.map(entry => entry.promise))
    const targets: ConnectionTarget[] = []
    const warnings: ConnectionWarning[] = []
    let anyFulfilled = false
    for (let index = 0; index < results.length; index += 1) {
      const result = results[index]
      const entry = entries[index]
      if (result === undefined || entry === undefined) continue
      if (result.status === 'fulfilled') {
        anyFulfilled = true
        targets.push(...result.value)
      } else {
        warnings.push(toConnectionWarning(entry.source, result.reason))
      }
    }
    if (anyFulfilled) return { targets, warnings }
    const dbxResult = results[0]
    throw dbxResult !== undefined && dbxResult.status === 'rejected'
      ? dbxResult.reason
      : new GatewayError('tool-unavailable', 'dbx')
  }

  /** @inheritdoc */
  async listDatabases(connectionId: string, signal: AbortSignal): Promise<string[]> {
    if (isSlsConnectionId(connectionId)) return await this.requireSls().listDatabases(connectionId, signal)
    if (isDmsConnectionId(connectionId)) return await this.requireDms().listDatabases(connectionId, signal)
    return await this.options.dbx.listDatabases(connectionId, signal)
  }

  /** @inheritdoc */
  async execute(command: ExecuteCommand, signal: AbortSignal): Promise<GatewayResult> {
    if (isSlsConnectionId(command.connectionId)) return await this.requireSls().execute(command, signal)
    if (isDmsConnectionId(command.connectionId)) return await this.requireDms().execute(command, signal)
    return await this.options.dbx.execute(command, signal)
  }

  /** @inheritdoc */
  async listTables(command: ListTablesCommand, signal: AbortSignal): Promise<TableInfo[]> {
    if (isSlsConnectionId(command.connectionId)) return await this.requireSls().listTables(command, signal)
    if (isDmsConnectionId(command.connectionId)) return await this.requireDms().listTables(command, signal)
    return await this.options.dbx.listTables(command, signal)
  }

  /** @inheritdoc */
  async describeTable(command: DescribeTableCommand, signal: AbortSignal): Promise<ColumnMeta[]> {
    if (isSlsConnectionId(command.connectionId)) return await this.requireSls().describeTable(command, signal)
    if (isDmsConnectionId(command.connectionId)) return await this.requireDms().describeTable(command, signal)
    return await this.options.dbx.describeTable(command, signal)
  }

  /** Read CREATE DDL for DBX or DMS tables; returns null for SLS logstores. */
  async readTableDdl(command: DescribeTableCommand, signal: AbortSignal): Promise<{ text: string; truncated: boolean } | null> {
    if (isSlsConnectionId(command.connectionId)) return await this.requireSls().readTableDdl(command, signal)
    if (isDmsConnectionId(command.connectionId)) return await this.requireDms().readTableDdl(command, signal)
    return await this.options.dbx.readTableDdl(command, signal)
  }

  /** Hand off a SQL query to DBX desktop (unsupported for SLS and DMS). */
  executeAndShow(
    command: { readonly sql: string; readonly connectionId: string; readonly database: string | null },
    signal: AbortSignal,
  ): Promise<string> {
    if (isSlsConnectionId(command.connectionId) || isDmsConnectionId(command.connectionId)) {
      return Promise.reject(new GatewayError('tool-unavailable', 'dbx'))
    }
    return this.options.dbx.executeAndShow(command, signal)
  }

  /** Open a table in DBX desktop (unsupported for SLS and DMS). */
  openTable(command: DescribeTableCommand, signal: AbortSignal): Promise<string> {
    if (isSlsConnectionId(command.connectionId) || isDmsConnectionId(command.connectionId)) {
      return Promise.reject(new GatewayError('tool-unavailable', 'dbx'))
    }
    return this.options.dbx.openTable(command, signal)
  }
}

/** Map a rejected gateway error into a partial-discovery warning. */
function toConnectionWarning(source: 'dbx' | 'sls' | 'dms', error: unknown): ConnectionWarning {
  if (error instanceof GatewayError) return { source, code: error.code, detail: error.message }
  if (error instanceof Error) return { source, code: 'gateway-error', detail: error.message }
  return { source, code: 'gateway-error', detail: String(error) }
}
