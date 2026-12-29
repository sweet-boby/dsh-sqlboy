/**
 * HTTP face of the Host half: exact routes on the DSH web server, each
 * translating a request into one application call.
 *
 * Security posture: the routes live on the same origin as the DSH Web UI, so
 * they ask for a per-boot token that only same-origin script can read, and
 * they reject a cross-origin Origin header. A page on another site can neither
 * read /config.json (no CORS headers) nor send the custom header without a
 * preflight this server never grants.
 *
 * Failure payloads carry a code and, at most, verbatim external text: the card
 * owns every sentence a user reads.
 *
 * @module dsh-sqlboy/infrastructure/http/routes
 */

import type { IncomingMessage, ServerResponse } from 'node:http'
import { GatewayError, type DescribeTableCommand } from '../../application/ports.js'
import type { DbxSqlGateway } from '../dbx/dbx-sql-gateway.js'
import { parseReference } from '../../domain/sql-table.js'
import { normalizeSql } from '../../domain/sql-source.js'
import { classifySql, isReadOnlyKind } from '../../domain/statement.js'
import type { SqlFailure } from '../../domain/result-set.js'
import type { DescribeColumns } from '../../application/describe-columns.js'
import type { DescribeSchema } from '../../application/describe-schema.js'
import type { ExecuteSql } from '../../application/execute-sql.js'
import type { ListTargets } from '../../application/list-targets.js'
import {
  COLUMNS_PATH, CONFIG_PATH, CONNECTIONS_PATH, DATABASES_PATH, EXECUTE_PATH, HEALTH_PATH,
  OPEN_IN_DBX_PATH, OPEN_TABLE_IN_DBX_PATH, SCHEMA_PATH, TABLE_DETAILS_PATH, TOKEN_HEADER,
} from '../../wire.js'
import type {
  ActionPayload, ColumnsPayload, ColumnsRequestBody, ConnectionsPayload, DatabasesPayload, ExecutePayload,
  ExecuteRequestBody, HealthPayload, OpenInDbxRequest, RunnerConfig, SchemaPayload, SchemaRequestBody,
  TableDetailsPart, TableDetailsPayload,
} from '../../wire.js'

/** Largest request body this route accepts, in bytes. */
const MAX_BODY_BYTES = 1_000_000

/** One exact route on the Host web server. */
export interface ExactRoute {
  readonly kind: 'exact'
  readonly path: string
  readonly handler: (req: IncomingMessage, res: ServerResponse) => void
}

/** The web-server slice this module registers on. */
export interface RouteServer {
  /**
   * Register one exact route.
   * @param route - path and handler.
   * @returns the disposer removing the route.
   */
  register(route: ExactRoute): () => void
}

/** Everything the routes need to answer. */
export interface RouteDeps {
  /** Host web server. */
  readonly server: RouteServer
  /** Run use case. */
  readonly executeSql: ExecuteSql
  /** Listing use case. */
  readonly listTargets: ListTargets
  /** Catalog lookup that enriches result headers. */
  readonly describeColumns: DescribeColumns
  /** Catalog lookup that feeds the editor's completion list. */
  readonly describeSchema: DescribeSchema
  readonly tableDetails: Pick<DbxSqlGateway, 'describeTable' | 'readTableDdl'>
  /** Optional Host readiness inspector for /health. */
  readonly health?: () => HealthPayload
  /** Optional DBX desktop UI handoff actions. */
  readonly desktopHandoff?: Pick<DbxSqlGateway, 'executeAndShow' | 'openTable'>
  /** Bootstrap facts, including the request token. */
  readonly config: RunnerConfig
}

/**
 * Register every route and return one disposer.
 * @param deps - server, use cases, and bootstrap facts.
 * @returns a function removing every route.
 */
export function registerRoutes(deps: RouteDeps): () => void {
  const disposers = [
    deps.server.register({ kind: 'exact', path: CONFIG_PATH, handler: (req, res) => {
      if (!allowMethod(req, res, ['GET', 'HEAD'])) return
      writeJson(res, 200, deps.config, req.method === 'HEAD')
    } }),
    deps.server.register({ kind: 'exact', path: HEALTH_PATH, handler: (req, res) => {
      if (!allowMethod(req, res, ['GET'])) return
      if (!authorized(req, deps.config.token)) return deny(res)
      const payload: HealthPayload = deps.health?.() ?? {
        ok: true,
        toolsService: true,
        serverName: deps.config.serverName,
        registeredTools: [],
        missingCoreTools: [],
        desktopHandoffAvailable: deps.desktopHandoff !== undefined,
      }
      writeJson(res, 200, payload)
    } }),
    deps.server.register({ kind: 'exact', path: OPEN_IN_DBX_PATH, handler: (req, res) => {
      if (!allowMethod(req, res, ['POST'])) return
      if (!authorized(req, deps.config.token) || !sameOrigin(req)) return deny(res)
      void withCancellation(res, async signal => {
        if (deps.desktopHandoff === undefined) {
          writeFailure(res, 502, { code: 'tool-unavailable', detail: 'dbx_execute_and_show' })
          return
        }
        let body: OpenInDbxRequest
        try {
          body = parseOpenInDbxBody(await readBody(req))
        } catch (error) {
          writeFailure(res, 400, { code: 'gateway-error', detail: error instanceof Error ? error.message : '' })
          return
        }
        const sql = normalizeSql(body.sql)
        if (sql.length === 0) {
          writeFailure(res, 400, { code: 'empty-sql', detail: '' })
          return
        }
        const info = classifySql(sql)
        if (deps.config.readOnly && !isReadOnlyKind(info.kind)) {
          writeFailure(res, 400, { code: 'read-only-blocked', detail: '' })
          return
        }
        try {
          const detail = await deps.desktopHandoff.executeAndShow({ sql, connectionId: body.connectionId, database: body.database }, signal)
          const payload: ActionPayload = { ok: true, detail }
          writeJson(res, 200, payload)
        } catch (error) {
          writeFailure(res, 502, toRouteFailure(error))
        }
      })
    } }),
    deps.server.register({ kind: 'exact', path: OPEN_TABLE_IN_DBX_PATH, handler: (req, res) => {
      if (!allowMethod(req, res, ['POST'])) return
      if (!authorized(req, deps.config.token) || !sameOrigin(req)) return deny(res)
      void withCancellation(res, async signal => {
        if (deps.desktopHandoff === undefined) {
          writeFailure(res, 502, { code: 'tool-unavailable', detail: 'dbx_open_table' })
          return
        }
        let command: DescribeTableCommand
        try {
          const body: unknown = JSON.parse(await readBody(req))
          if (typeof body !== 'object' || body === null) throw new Error('expected a JSON object')
          const { connectionId, database, table: name } = body as Record<string, unknown>
          if (typeof connectionId !== 'string' || connectionId.length === 0) throw new Error('connectionId is required')
          if (database !== null && typeof database !== 'string') throw new Error('database must be a string or null')
          const table = typeof name === 'string' ? parseReference(name) : null
          if (table === null) throw new Error('one valid table identifier is required')
          command = { connectionId, database, table }
        } catch (error) {
          writeFailure(res, 400, { code: 'gateway-error', detail: error instanceof Error ? error.message : '' })
          return
        }
        try {
          const detail = await deps.desktopHandoff.openTable(command, signal)
          const payload: ActionPayload = { ok: true, detail }
          writeJson(res, 200, payload)
        } catch (error) {
          writeFailure(res, 502, toRouteFailure(error))
        }
      })
    } }),
    deps.server.register({ kind: 'exact', path: CONNECTIONS_PATH, handler: (req, res) => {
      if (!allowMethod(req, res, ['GET'])) return
      if (!authorized(req, deps.config.token)) return deny(res)
      void withCancellation(res, async signal => {
        const outcome = await deps.listTargets.connections(signal)
        const payload: ConnectionsPayload = outcome.ok
          ? {
            ok: true,
            targets: outcome.targets,
            ...(outcome.warnings !== undefined && outcome.warnings.length > 0
              ? { warnings: outcome.warnings }
              : {}),
          }
          : { ok: false, failure: outcome.failure }
        writeJson(res, outcome.ok ? 200 : 502, payload)
      })
    } }),
    deps.server.register({ kind: 'exact', path: DATABASES_PATH, handler: (req, res) => {
      if (!allowMethod(req, res, ['GET'])) return
      if (!authorized(req, deps.config.token)) return deny(res)
      const connectionId = new URL(req.url ?? '/', 'http://localhost').searchParams.get('connectionId') ?? ''
      void withCancellation(res, async signal => {
        const outcome = await deps.listTargets.databases(connectionId, signal)
        const payload: DatabasesPayload = outcome.ok
          ? { ok: true, databases: outcome.databases }
          : { ok: false, failure: outcome.failure }
        writeJson(res, outcome.ok ? 200 : 502, payload)
      })
    } }),
    deps.server.register({ kind: 'exact', path: COLUMNS_PATH, handler: (req, res) => {
      if (!allowMethod(req, res, ['POST'])) return
      if (!authorized(req, deps.config.token) || !sameOrigin(req)) return deny(res)
      void withCancellation(res, async signal => {
        let body: ColumnsRequestBody
        try {
          body = parseColumnsBody(await readBody(req))
        } catch (error) {
          writeFailure(res, 400, { code: 'gateway-error', detail: error instanceof Error ? error.message : '' })
          return
        }
        const outcome = await deps.describeColumns.run(
          { sql: body.sql, connectionId: body.connectionId, database: body.database },
          signal,
        )
        const payload: ColumnsPayload = {
          ok: true,
          columns: outcome.columns,
          attempted: outcome.attempted,
          failures: outcome.failures,
        }
        writeJson(res, 200, payload)
      })
    } }),
    deps.server.register({ kind: 'exact', path: SCHEMA_PATH, handler: (req, res) => {
      if (!allowMethod(req, res, ['POST'])) return
      if (!authorized(req, deps.config.token) || !sameOrigin(req)) return deny(res)
      void withCancellation(res, async signal => {
        let body: SchemaRequestBody
        try {
          body = parseSchemaBody(await readBody(req))
        } catch (error) {
          writeFailure(res, 400, { code: 'gateway-error', detail: error instanceof Error ? error.message : '' })
          return
        }
        const outcome = await deps.describeSchema.run(
          { connectionId: body.connectionId, database: body.database, tables: body.tables },
          signal,
        )
        const payload: SchemaPayload = {
          ok: true,
          tables: outcome.tables,
          columns: outcome.columns,
          failures: outcome.failures,
        }
        writeJson(res, 200, payload)
      })
    } }),
    deps.server.register({ kind: 'exact', path: TABLE_DETAILS_PATH, handler: (req, res) => {
      if (!allowMethod(req, res, ['POST'])) return
      if (!authorized(req, deps.config.token) || !sameOrigin(req)) return deny(res)
      void withCancellation(res, async signal => {
        let command: DescribeTableCommand
        try {
          const body: unknown = JSON.parse(await readBody(req))
          if (typeof body !== 'object' || body === null) throw new Error('expected a JSON object')
          const { connectionId, database, table: name } = body as Record<string, unknown>
          if (typeof connectionId !== 'string' || connectionId.length === 0) throw new Error('connectionId is required')
          if (database !== null && typeof database !== 'string') throw new Error('database must be a string or null')
          const table = typeof name === 'string' ? parseReference(name) : null
          if (table === null) throw new Error('one valid table identifier is required')
          command = { connectionId, database, table }
        } catch (error) {
          writeFailure(res, 400, { code: 'gateway-error', detail: error instanceof Error ? error.message : '' })
          return
        }
        const [columns, ddl] = await Promise.all([
          readPart(() => deps.tableDetails.describeTable(command, signal)),
          readPart(() => deps.tableDetails.readTableDdl(command, signal)),
        ])
        const payload: TableDetailsPayload = { ok: true, columns, ddl }
        writeJson(res, 200, payload)
      })
    } }),
    deps.server.register({ kind: 'exact', path: EXECUTE_PATH, handler: (req, res) => {
      if (!allowMethod(req, res, ['POST'])) return
      if (!authorized(req, deps.config.token) || !sameOrigin(req)) return deny(res)
      void withCancellation(res, async signal => {
        let body: ExecuteRequestBody
        try {
          body = parseExecuteBody(await readBody(req))
        } catch (error) {
          writeFailure(res, 400, { code: 'gateway-error', detail: error instanceof Error ? error.message : '' })
          return
        }
        const outcome = await deps.executeSql.run(
          {
            sql: body.sql,
            connectionId: body.connectionId,
            database: body.database,
            maxRows: body.maxRows,
            ...(body.timeRange !== undefined ? { timeRange: body.timeRange } : {}),
            ...(body.topic !== undefined ? { topic: body.topic } : {}),
            ...(body.powerSql !== undefined ? { powerSql: body.powerSql } : {}),
          },
          signal,
        )
        const payload: ExecutePayload = outcome.ok
          ? { ok: true, result: outcome.result }
          : { ok: false, failure: outcome.failure }
        writeJson(res, outcome.ok ? 200 : 502, payload)
      })
    } }),
  ]
  return () => {
    for (const dispose of disposers) dispose()
  }
}

/**
 * Run the handler with an abort signal that fires when the client disconnects.
 * The signal follows the response, not the request: a request stream closes as
 * soon as its body is read, which is long before the work is done.
 */
async function withCancellation(
  res: ServerResponse,
  run: (signal: AbortSignal) => Promise<void>,
): Promise<void> {
  const controller = new AbortController()
  const abort = (): void => {
    if (!res.writableEnded) controller.abort()
  }
  res.once('close', abort)
  try {
    await run(controller.signal)
  } catch (error) {
    if (!res.headersSent) {
      writeFailure(res, 500, { code: 'gateway-error', detail: error instanceof Error ? error.message : '' })
    }
  } finally {
    res.off('close', abort)
  }
}

/** Enforce the verb set, answering 405 with the allowed methods. */
function allowMethod(req: IncomingMessage, res: ServerResponse, allowed: readonly string[]): boolean {
  if (allowed.includes(req.method ?? 'GET')) return true
  res.writeHead(405, { allow: allowed.join(', '), 'content-type': 'application/json; charset=utf-8' })
  res.end(JSON.stringify({ ok: false, failure: { code: 'gateway-error', detail: '' } }))
  return false
}

/** Whether the request carries the per-boot token. */
function authorized(req: IncomingMessage, token: string): boolean {
  const header = req.headers[TOKEN_HEADER]
  const value = Array.isArray(header) ? header[0] : header
  return typeof value === 'string' && value === token
}

/** Whether a present Origin header names this server's own authority. */
function sameOrigin(req: IncomingMessage): boolean {
  const origin = req.headers.origin
  if (origin === undefined) return true
  const host = req.headers.host
  if (host === undefined) return false
  try {
    return new URL(origin).host === host
  } catch {
    return false
  }
}

/** Answer a rejected request without revealing which check failed. */
function deny(res: ServerResponse): void {
  writeFailure(res, 403, { code: 'unauthorized', detail: '' })
}

/** Read the whole request body, refusing oversized payloads. */
async function readBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = []
  let total = 0
  for await (const chunk of req) {
    const buffer = typeof chunk === 'string' ? Buffer.from(chunk) : (chunk as Buffer)
    total += buffer.length
    if (total > MAX_BODY_BYTES) throw new Error('request body too large')
    chunks.push(buffer)
  }
  return Buffer.concat(chunks).toString('utf8')
}

/** Validate the execute body at the HTTP boundary. */
function parseExecuteBody(text: string): ExecuteRequestBody {
  const parsed: unknown = JSON.parse(text)
  if (typeof parsed !== 'object' || parsed === null) throw new Error('expected a JSON object')
  const record = parsed as Record<string, unknown>
  const { sql, connectionId, database, maxRows, timeRange, topic, powerSql } = record
  if (typeof sql !== 'string' || sql.length === 0) throw new Error('sql must be a non-empty string')
  if (typeof connectionId !== 'string' || connectionId.length === 0) throw new Error('connectionId is required')
  if (database !== null && typeof database !== 'string') throw new Error('database must be a string or null')
  if (maxRows !== null && typeof maxRows !== 'number') throw new Error('maxRows must be a number or null')
  if (timeRange !== undefined && timeRange !== null && typeof timeRange !== 'string') {
    throw new Error('timeRange must be a string or null')
  }
  if (topic !== undefined && topic !== null && typeof topic !== 'string') {
    throw new Error('topic must be a string or null')
  }
  if (powerSql !== undefined && powerSql !== null && typeof powerSql !== 'boolean') {
    throw new Error('powerSql must be a boolean or null')
  }
  return {
    sql,
    connectionId,
    database,
    maxRows,
    ...(timeRange !== undefined ? { timeRange } : {}),
    ...(topic !== undefined ? { topic } : {}),
    ...(powerSql !== undefined ? { powerSql } : {}),
  }
}

/** Validate the columns body at the HTTP boundary. */
function parseColumnsBody(text: string): ColumnsRequestBody {
  const parsed: unknown = JSON.parse(text)
  if (typeof parsed !== 'object' || parsed === null) throw new Error('expected a JSON object')
  const record = parsed as Record<string, unknown>
  const { sql, connectionId, database } = record
  if (typeof sql !== 'string' || sql.length === 0) throw new Error('sql must be a non-empty string')
  if (typeof connectionId !== 'string' || connectionId.length === 0) throw new Error('connectionId is required')
  if (database !== null && typeof database !== 'string') throw new Error('database must be a string or null')
  return { sql, connectionId, database }
}

/** Validate the completion catalog body at the HTTP boundary. */
function parseSchemaBody(text: string): SchemaRequestBody {
  const parsed: unknown = JSON.parse(text)
  if (typeof parsed !== 'object' || parsed === null) throw new Error('expected a JSON object')
  const record = parsed as Record<string, unknown>
  const { connectionId, database, tables } = record
  if (typeof connectionId !== 'string' || connectionId.length === 0) throw new Error('connectionId is required')
  if (database !== null && typeof database !== 'string') throw new Error('database must be a string or null')
  if (tables !== undefined && tables !== null) {
    if (!Array.isArray(tables) || tables.some(entry => typeof entry !== 'string')) {
      throw new Error('tables must be an array of strings')
    }
  }
  return { connectionId, database, tables: Array.isArray(tables) ? tables as string[] : [] }
}

/** Validate the open-in-dbx body at the HTTP boundary. */
function parseOpenInDbxBody(text: string): OpenInDbxRequest {
  const parsed: unknown = JSON.parse(text)
  if (typeof parsed !== 'object' || parsed === null) throw new Error('expected a JSON object')
  const record = parsed as Record<string, unknown>
  const { sql, connectionId, database } = record
  if (typeof sql !== 'string' || sql.length === 0) throw new Error('sql must be a non-empty string')
  if (typeof connectionId !== 'string' || connectionId.length === 0) throw new Error('connectionId is required')
  if (database !== null && typeof database !== 'string') throw new Error('database must be a string or null')
  return { sql, connectionId, database }
}

/** Reduce a route exception to a classified failure. */
function toRouteFailure(error: unknown): SqlFailure {
  if (error instanceof GatewayError) return { code: error.code, detail: error.message }
  if (error instanceof Error) return { code: 'gateway-error', detail: error.message }
  return { code: 'gateway-error', detail: String(error) }
}

/** Write one classified failure. */
function writeFailure(res: ServerResponse, status: number, failure: SqlFailure): void {
  writeJson(res, status, { ok: false, failure })
}

/** Write one JSON response. */
function writeJson(res: ServerResponse, status: number, value: unknown, headOnly = false): void {
  const body = JSON.stringify(value)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'content-length': Buffer.byteLength(body),
    'x-content-type-options': 'nosniff',
  })
  res.end(headOnly ? undefined : body)
}

/** Keep a successful metadata part visible if the other read fails. */
async function readPart<T>(read: () => Promise<T>): Promise<TableDetailsPart<T>> {
  try { return { ok: true, value: await read() } }
  catch (error) { return { ok: false, detail: error instanceof Error ? error.message : '' } }
}
