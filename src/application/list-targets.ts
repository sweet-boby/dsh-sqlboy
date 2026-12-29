/**
 * Use case: what the card may target — connections, and the databases on one
 * connection.
 *
 * @module dsh-sqlboy/application/list-targets
 */

import type { ConnectionTarget, SqlFailure } from '../domain/result-set.js'
import type { ConnectionWarning } from '../wire.js'
import { GatewayError, type SqlGateway } from './ports.js'

/** Optional gateway capability that reports partial-discovery warnings. */
interface DetailedConnectionsGateway extends SqlGateway {
  listConnectionsDetailed?(
    signal: AbortSignal,
  ): Promise<{ readonly targets: ConnectionTarget[]; readonly warnings: ConnectionWarning[] }>
}

/** Connections, or why they could not be listed. */
export type TargetListOutcome =
  | {
    readonly ok: true
    readonly targets: readonly ConnectionTarget[]
    readonly warnings?: readonly ConnectionWarning[] | undefined
  }
  | { readonly ok: false; readonly failure: SqlFailure }

/** Databases on one connection, or why they could not be listed. */
export type DatabaseListOutcome =
  | { readonly ok: true; readonly databases: readonly string[] }
  | { readonly ok: false; readonly failure: SqlFailure }

/** One listing, classified. */
export class ListTargets {
  /**
   * @param gateway - database port the listing goes through.
   */
  constructor(private readonly gateway: SqlGateway) {}

  /**
   * List targetable connections.
   * @param signal - cancellation owned by the HTTP request.
   * @returns connections, or a failure the card renders.
   */
  async connections(signal: AbortSignal): Promise<TargetListOutcome> {
    try {
      const gateway: DetailedConnectionsGateway = this.gateway
      if (typeof gateway.listConnectionsDetailed === 'function') {
        const detailed = await gateway.listConnectionsDetailed(signal)
        return detailed.warnings.length > 0
          ? { ok: true, targets: detailed.targets, warnings: detailed.warnings }
          : { ok: true, targets: detailed.targets }
      }
      return { ok: true, targets: await this.gateway.listConnections(signal) }
    } catch (error) {
      return { ok: false, failure: toFailure(error) }
    }
  }

  /**
   * List the databases on one connection.
   * @param connectionId - connection to inspect.
   * @param signal - cancellation owned by the HTTP request.
   * @returns database names, or a failure the card renders.
   */
  async databases(connectionId: string, signal: AbortSignal): Promise<DatabaseListOutcome> {
    try {
      return { ok: true, databases: await this.gateway.listDatabases(connectionId, signal) }
    } catch (error) {
      return { ok: false, failure: toFailure(error) }
    }
  }
}

/** Reduce any thrown value to a classified failure; the card owns the sentence. */
function toFailure(error: unknown): SqlFailure {
  if (error instanceof GatewayError) return { code: error.code, detail: error.message }
  if (error instanceof Error) return { code: 'gateway-error', detail: error.message }
  return { code: 'gateway-error', detail: String(error) }
}
