/**
 * Use case: run one SQL code block against one connection under the deployment
 * policy, and hand back either a result or a classified failure.
 *
 * @module dsh-sqlboy/application/execute-sql
 */

import { isDmsConnectionId } from '../domain/dms-target.js'
import type { ExecutionOutcome, ResultSet, SqlFailure, SqlFailureCode } from '../domain/result-set.js'
import { isSlsConnectionId, parseSlsQuery } from '../domain/sls-query.js'
import { classifySql, isReadOnlyKind } from '../domain/statement.js'
import { normalizeSql } from '../domain/sql-source.js'
import { GatewayError, type SqlGateway } from './ports.js'

/** Deployment policy for running SQL from a conversation. */
export interface ExecuteSqlPolicy {
  /** Refuse anything that is not a read statement. */
  readonly readOnly: boolean
  /** Row ceiling requested from the database when the card does not choose one. */
  readonly maxRows: number
  /** Highest row ceiling a card may request. */
  readonly maxRowsCeiling: number
  /** Statements allowed in one code block. */
  readonly maxStatements: number
  /** Refuse non-read DMS statements regardless of `readOnly`; defaults to true. */
  readonly dmsReadOnly?: boolean | undefined
}

/** What the card asks for. */
export interface ExecuteSqlCommand {
  /** SQL source from the code block. */
  readonly sql: string
  /** Target connection id. */
  readonly connectionId: string
  /** Database to select, or null for the connection default. */
  readonly database: string | null
  /** Row ceiling chosen by the card, or null for the policy default. */
  readonly maxRows: number | null
  /** Optional SLS time-range expression. */
  readonly timeRange?: string | null | undefined
  /** Optional SLS log topic filter. */
  readonly topic?: string | null | undefined
  /** Optional SLS Dedicated SQL flag. */
  readonly powerSql?: boolean | null | undefined
}

/** One run, policy applied, timing measured. */
export class ExecuteSql {
  /**
   * @param gateway - database port the run goes through.
   * @param policy - read-only, row, and statement limits.
   */
  constructor(private readonly gateway: SqlGateway, private readonly policy: ExecuteSqlPolicy) {}

  /**
   * Validate the request, then run it.
   * @param command - SQL, target, and row ceiling from the card.
   * @param signal - cancellation owned by the HTTP request.
   * @returns the result, or a failure the card renders.
   */
  async run(command: ExecuteSqlCommand, signal: AbortSignal): Promise<ExecutionOutcome> {
    const sql = normalizeSql(command.sql)
    if (sql.length === 0) return failure('empty-sql')
    if (isSlsConnectionId(command.connectionId)) {
      if (parseSlsQuery(sql).query.length === 0) return failure('empty-sql')
    } else if (isDmsConnectionId(command.connectionId)) {
      const info = classifySql(sql)
      const dmsReadOnly = this.policy.dmsReadOnly ?? true
      if (dmsReadOnly && (!isReadOnlyKind(info.kind) || info.kind === 'unknown')) return failure('read-only-blocked')
      if (info.statements > 1) return failure('too-many-statements', String(info.statements))
    } else {
      const info = classifySql(sql)
      if (this.policy.readOnly && !isReadOnlyKind(info.kind)) return failure('read-only-blocked')
      if (this.policy.readOnly && info.kind === 'unknown') return failure('read-only-blocked')
      if (info.statements > this.policy.maxStatements) return failure('too-many-statements', String(info.statements))
    }
    const maxRows = clampRows(command.maxRows ?? this.policy.maxRows, this.policy.maxRowsCeiling)
    const started = performance.now()
    try {
      const raw = await this.gateway.execute(
        {
          sql,
          connectionId: command.connectionId,
          database: command.database,
          maxRows,
          ...(command.timeRange !== undefined ? { timeRange: command.timeRange } : {}),
          ...(command.topic !== undefined ? { topic: command.topic } : {}),
          ...(command.powerSql !== undefined ? { powerSql: command.powerSql } : {}),
        },
        signal,
      )
      const result: ResultSet = { ...raw, elapsedMs: Math.round(performance.now() - started) }
      return { ok: true, result }
    } catch (error) {
      return { ok: false, failure: toFailure(error) }
    }
  }
}

/** Clamp a requested row ceiling into the policy window. */
function clampRows(requested: number, ceiling: number): number {
  if (!Number.isFinite(requested)) return ceiling
  return Math.min(Math.max(1, Math.trunc(requested)), ceiling)
}

/** Reduce any thrown value to a classified failure. */
function toFailure(error: unknown): SqlFailure {
  if (error instanceof GatewayError) return { code: error.code, detail: error.message }
  if (error instanceof Error) return { code: 'gateway-error', detail: error.message }
  return { code: 'gateway-error', detail: String(error) }
}

/**
 * Build a policy failure. Copy belongs to the card, so only mechanically
 * derived values travel as detail.
 */
function failure(code: SqlFailureCode, detail = ''): ExecutionOutcome {
  return { ok: false, failure: { code, detail } }
}
