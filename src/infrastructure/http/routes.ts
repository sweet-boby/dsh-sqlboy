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
import type {
  DmsCreateOrderInput, DmsOrderListPage, DmsOrderMetadata, DmsOrderStatusFilter,
  DmsOrderSubmitConfirmInfo, DmsOrderSummary, DmsOrderUser,
} from '../../domain/dms-order.js'
import {
  COLUMNS_PATH, CONFIG_PATH, CONNECTIONS_PATH, DATABASES_PATH,
  DMS_ORDER_CLOSE_PATH, DMS_ORDER_CONFIRM_INFO_PATH, DMS_ORDER_CREATE_PATH, DMS_ORDER_DETAIL_PATH,
  DMS_ORDER_LIST_PATH, DMS_ORDER_META_PATH, DMS_ORDER_MODIFY_ROWS_PATH, DMS_ORDER_MODIFY_SQL_PATH,
  DMS_ORDER_SUBMIT_PATH, DMS_ORDER_USERS_PATH, EXECUTE_PATH, HEALTH_PATH, OPEN_IN_DBX_PATH,
  OPEN_TABLE_IN_DBX_PATH, SCHEMA_PATH, TABLE_DETAILS_PATH, TOKEN_HEADER,
} from '../../wire.js'
import type {
  ActionPayload, ColumnsPayload, ColumnsRequestBody, ConnectionsPayload, DatabasesPayload,
  DmsOrderActionPayload, DmsOrderCloseRequest, DmsOrderConfirmInfoPayload, DmsOrderCreatePayload,
  DmsOrderCreateRequest, DmsOrderDetailPayload, DmsOrderIdRequest, DmsOrderListPayload,
  DmsOrderMetaPayload, DmsOrderModifyRowsRequest, DmsOrderModifySqlRequest, DmsOrderUsersPayload,
  ExecutePayload, ExecuteRequestBody, HealthPayload, OpenInDbxRequest, RunnerConfig, SchemaPayload,
  SchemaRequestBody, TableDetailsPart, TableDetailsPayload,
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

/** DMS Data Change Order operations exposed over `/dsh-sqlboy/dms-order/*`. */
export interface DmsOrderPort {
  getMetadata(signal: AbortSignal): Promise<DmsOrderMetadata>
  searchUsers(query: string, signal: AbortSignal): Promise<DmsOrderUser[]>
  createOrder(
    input: DmsCreateOrderInput,
    signal: AbortSignal,
  ): Promise<{ readonly orderId: number; readonly detailUrl: string }>
  getOrderDetail(orderId: number, signal: AbortSignal): Promise<DmsOrderSummary>
  modifyAffectRows(orderId: number, estimateAffectRows: number, signal: AbortSignal): Promise<void>
  modifyExecSqlAndRetry(orderId: number, sql: string, signal: AbortSignal): Promise<void>
  getSubmitConfirmInfo(orderId: number, signal: AbortSignal): Promise<DmsOrderSubmitConfirmInfo>
  submitOrderApproval(orderId: number, signal: AbortSignal): Promise<void>
  closeOrder(orderId: number, message: string, signal: AbortSignal): Promise<void>
  listMyOrders(
    options: {
      readonly pageNumber?: number | undefined
      readonly pageSize?: number | undefined
      readonly orderStatus?: DmsOrderStatusFilter | undefined
    },
    signal: AbortSignal,
  ): Promise<DmsOrderListPage>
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
  /** Optional DMS Data Change Order gateway (enabled when `dms.changeOrder` is true). */
  readonly dmsOrders?: DmsOrderPort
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
    deps.server.register({ kind: 'exact', path: DMS_ORDER_META_PATH, handler: (req, res) => {
      if (!allowMethod(req, res, ['GET'])) return
      if (!authorized(req, deps.config.token)) return deny(res)
      void withCancellation(res, async signal => {
        const orders = requireDmsOrders(deps, res)
        if (orders === null) return
        try {
          const metadata = await orders.getMetadata(signal)
          const payload: DmsOrderMetaPayload = { ok: true, metadata }
          writeJson(res, 200, payload)
        } catch (error) {
          writeFailure(res, 502, toRouteFailure(error))
        }
      })
    } }),
    deps.server.register({ kind: 'exact', path: DMS_ORDER_USERS_PATH, handler: (req, res) => {
      if (!allowMethod(req, res, ['GET'])) return
      if (!authorized(req, deps.config.token)) return deny(res)
      const query = new URL(req.url ?? '/', 'http://localhost').searchParams.get('q') ?? ''
      void withCancellation(res, async signal => {
        const orders = requireDmsOrders(deps, res)
        if (orders === null) return
        try {
          const users = await orders.searchUsers(query, signal)
          const payload: DmsOrderUsersPayload = { ok: true, users }
          writeJson(res, 200, payload)
        } catch (error) {
          writeFailure(res, 502, toRouteFailure(error))
        }
      })
    } }),
    deps.server.register({ kind: 'exact', path: DMS_ORDER_CREATE_PATH, handler: (req, res) => {
      if (!allowMethod(req, res, ['POST'])) return
      if (!authorized(req, deps.config.token) || !sameOrigin(req)) return deny(res)
      void withCancellation(res, async signal => {
        const orders = requireDmsOrders(deps, res)
        if (orders === null) return
        let body: DmsOrderCreateRequest
        try {
          body = parseDmsOrderCreateBody(await readBody(req))
        } catch (error) {
          writeFailure(res, 400, { code: 'gateway-error', detail: error instanceof Error ? error.message : '' })
          return
        }
        try {
          const created = await orders.createOrder(body, signal)
          const payload: DmsOrderCreatePayload = { ok: true, orderId: created.orderId, detailUrl: created.detailUrl }
          writeJson(res, 200, payload)
        } catch (error) {
          writeFailure(res, 502, toRouteFailure(error))
        }
      })
    } }),
    deps.server.register({ kind: 'exact', path: DMS_ORDER_DETAIL_PATH, handler: (req, res) => {
      if (!allowMethod(req, res, ['GET'])) return
      if (!authorized(req, deps.config.token)) return deny(res)
      void withCancellation(res, async signal => {
        const orders = requireDmsOrders(deps, res)
        if (orders === null) return
        let orderId: number
        try {
          orderId = parsePositiveIntParam(new URL(req.url ?? '/', 'http://localhost'), 'orderId')
        } catch (error) {
          writeFailure(res, 400, { code: 'gateway-error', detail: error instanceof Error ? error.message : '' })
          return
        }
        try {
          const order = await orders.getOrderDetail(orderId, signal)
          const payload: DmsOrderDetailPayload = { ok: true, order }
          writeJson(res, 200, payload)
        } catch (error) {
          writeFailure(res, 502, toRouteFailure(error))
        }
      })
    } }),
    deps.server.register({ kind: 'exact', path: DMS_ORDER_MODIFY_ROWS_PATH, handler: (req, res) => {
      if (!allowMethod(req, res, ['POST'])) return
      if (!authorized(req, deps.config.token) || !sameOrigin(req)) return deny(res)
      void withCancellation(res, async signal => {
        const orders = requireDmsOrders(deps, res)
        if (orders === null) return
        let body: DmsOrderModifyRowsRequest
        try {
          body = parseDmsOrderModifyRowsBody(await readBody(req))
        } catch (error) {
          writeFailure(res, 400, { code: 'gateway-error', detail: error instanceof Error ? error.message : '' })
          return
        }
        try {
          await orders.modifyAffectRows(body.orderId, body.estimateAffectRows, signal)
          const payload: DmsOrderActionPayload = { ok: true }
          writeJson(res, 200, payload)
        } catch (error) {
          writeFailure(res, 502, toRouteFailure(error))
        }
      })
    } }),
    deps.server.register({ kind: 'exact', path: DMS_ORDER_MODIFY_SQL_PATH, handler: (req, res) => {
      if (!allowMethod(req, res, ['POST'])) return
      if (!authorized(req, deps.config.token) || !sameOrigin(req)) return deny(res)
      void withCancellation(res, async signal => {
        const orders = requireDmsOrders(deps, res)
        if (orders === null) return
        let body: DmsOrderModifySqlRequest
        try {
          body = parseDmsOrderModifySqlBody(await readBody(req))
        } catch (error) {
          writeFailure(res, 400, { code: 'gateway-error', detail: error instanceof Error ? error.message : '' })
          return
        }
        try {
          await orders.modifyExecSqlAndRetry(body.orderId, body.sql, signal)
          const payload: DmsOrderActionPayload = { ok: true }
          writeJson(res, 200, payload)
        } catch (error) {
          writeFailure(res, 502, toRouteFailure(error))
        }
      })
    } }),
    deps.server.register({ kind: 'exact', path: DMS_ORDER_CONFIRM_INFO_PATH, handler: (req, res) => {
      if (!allowMethod(req, res, ['GET'])) return
      if (!authorized(req, deps.config.token)) return deny(res)
      void withCancellation(res, async signal => {
        const orders = requireDmsOrders(deps, res)
        if (orders === null) return
        let orderId: number
        try {
          orderId = parsePositiveIntParam(new URL(req.url ?? '/', 'http://localhost'), 'orderId')
        } catch (error) {
          writeFailure(res, 400, { code: 'gateway-error', detail: error instanceof Error ? error.message : '' })
          return
        }
        try {
          const confirmInfo = await orders.getSubmitConfirmInfo(orderId, signal)
          const payload: DmsOrderConfirmInfoPayload = { ok: true, confirmInfo }
          writeJson(res, 200, payload)
        } catch (error) {
          writeFailure(res, 502, toRouteFailure(error))
        }
      })
    } }),
    deps.server.register({ kind: 'exact', path: DMS_ORDER_SUBMIT_PATH, handler: (req, res) => {
      if (!allowMethod(req, res, ['POST'])) return
      if (!authorized(req, deps.config.token) || !sameOrigin(req)) return deny(res)
      void withCancellation(res, async signal => {
        const orders = requireDmsOrders(deps, res)
        if (orders === null) return
        let body: DmsOrderIdRequest
        try {
          body = parseDmsOrderIdBody(await readBody(req))
        } catch (error) {
          writeFailure(res, 400, { code: 'gateway-error', detail: error instanceof Error ? error.message : '' })
          return
        }
        try {
          await orders.submitOrderApproval(body.orderId, signal)
          const payload: DmsOrderActionPayload = { ok: true }
          writeJson(res, 200, payload)
        } catch (error) {
          writeFailure(res, 502, toRouteFailure(error))
        }
      })
    } }),
    deps.server.register({ kind: 'exact', path: DMS_ORDER_CLOSE_PATH, handler: (req, res) => {
      if (!allowMethod(req, res, ['POST'])) return
      if (!authorized(req, deps.config.token) || !sameOrigin(req)) return deny(res)
      void withCancellation(res, async signal => {
        const orders = requireDmsOrders(deps, res)
        if (orders === null) return
        let body: DmsOrderCloseRequest
        try {
          body = parseDmsOrderCloseBody(await readBody(req))
        } catch (error) {
          writeFailure(res, 400, { code: 'gateway-error', detail: error instanceof Error ? error.message : '' })
          return
        }
        try {
          await orders.closeOrder(body.orderId, body.message, signal)
          const payload: DmsOrderActionPayload = { ok: true }
          writeJson(res, 200, payload)
        } catch (error) {
          writeFailure(res, 502, toRouteFailure(error))
        }
      })
    } }),
    deps.server.register({ kind: 'exact', path: DMS_ORDER_LIST_PATH, handler: (req, res) => {
      if (!allowMethod(req, res, ['GET'])) return
      if (!authorized(req, deps.config.token)) return deny(res)
      void withCancellation(res, async signal => {
        const orders = requireDmsOrders(deps, res)
        if (orders === null) return
        let options: {
          readonly pageNumber: number
          readonly pageSize: number
          readonly orderStatus: DmsOrderStatusFilter
          readonly pluginType: string
          readonly searchContent?: string
        }
        try {
          const url = new URL(req.url ?? '/', 'http://localhost')
          const rawPage = url.searchParams.get('pageNumber')
          const pageNumber = rawPage === null || rawPage.trim().length === 0 ? 1 : Number(rawPage)
          if (!Number.isInteger(pageNumber) || pageNumber <= 0) throw new Error('pageNumber must be a positive integer')
          const rawSize = url.searchParams.get('pageSize')
          const pageSize = rawSize === null || rawSize.trim().length === 0 ? 20 : Number(rawSize)
          if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > 50) throw new Error('pageSize must be between 1 and 50')
          const rawStatus = (url.searchParams.get('orderStatus') ?? 'ALL').trim().toUpperCase()
          if (rawStatus !== 'ALL' && rawStatus !== 'RUNNING' && rawStatus !== 'FINISHED') {
            throw new Error('orderStatus must be ALL, RUNNING, or FINISHED')
          }
          const rawOnlyDc = url.searchParams.get('onlyDataChange')
          const rawPluginType = url.searchParams.get('pluginType')
          const pluginType = rawOnlyDc === 'true' || rawOnlyDc === '1'
            ? 'DATA_CORRECT'
            : rawOnlyDc === 'false' || rawOnlyDc === '0'
              ? ''
              : (rawPluginType ?? '').trim()
          const rawSearch = (url.searchParams.get('searchContent') ?? '').trim().slice(0, 200)
          options = {
            pageNumber,
            pageSize,
            orderStatus: rawStatus,
            pluginType,
            ...(rawSearch.length > 0 ? { searchContent: rawSearch } : {}),
          }
        } catch (error) {
          writeFailure(res, 400, { code: 'gateway-error', detail: error instanceof Error ? error.message : '' })
          return
        }
        try {
          const page = await orders.listMyOrders(options, signal)
          const payload: DmsOrderListPayload = { ok: true, page }
          writeJson(res, 200, payload)
        } catch (error) {
          writeFailure(res, 502, toRouteFailure(error))
        }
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

/** Return the DMS order port, or answer 502 when the feature is disabled. */
function requireDmsOrders(deps: RouteDeps, res: ServerResponse): DmsOrderPort | null {
  if (deps.dmsOrders !== undefined) return deps.dmsOrders
  writeFailure(res, 502, { code: 'tool-unavailable', detail: 'dms-order' })
  return null
}

/** Parse a JSON string and require a plain object. */
function requireJsonObject(text: string): Record<string, unknown> {
  const parsed: unknown = JSON.parse(text)
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error('expected a JSON object')
  }
  return parsed as Record<string, unknown>
}

/** Read a required non-blank string field while preserving its exact text. */
function requireNonEmptyString(record: Record<string, unknown>, key: string): string {
  const value = record[key]
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new Error(key + ' must be a non-empty string')
  }
  return value
}

/** Read a required positive safe integer field. */
function requirePositiveInt(record: Record<string, unknown>, key: string): number {
  const value = record[key]
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1) {
    throw new Error(key + ' must be a positive integer')
  }
  return value
}

/** Read a required positive safe integer query parameter. */
function parsePositiveIntParam(url: URL, name: string): number {
  const raw = url.searchParams.get(name)
  if (raw === null || !/^[1-9]\d*$/u.test(raw)) {
    throw new Error(name + ' must be a positive integer')
  }
  const value = Number(raw)
  if (!Number.isSafeInteger(value) || value < 1) {
    throw new Error(name + ' must be a positive integer')
  }
  return value
}

/** Validate the DMS order creation request body. */
function parseDmsOrderCreateBody(text: string): DmsOrderCreateRequest {
  const record = requireJsonObject(text)
  const connectionId = requireNonEmptyString(record, 'connectionId')
  const database = requireNonEmptyString(record, 'database')
  const sql = requireNonEmptyString(record, 'sql')
  const comment = requireNonEmptyString(record, 'comment')
  const classify = requireNonEmptyString(record, 'classify')
  const execMode = requireNonEmptyString(record, 'execMode')
  const estimateAffectRows = requirePositiveInt(record, 'estimateAffectRows')
  const rollbackSqlRaw = record.rollbackSql
  if (rollbackSqlRaw !== undefined && rollbackSqlRaw !== null && typeof rollbackSqlRaw !== 'string') {
    throw new Error('rollbackSql must be a string or null')
  }
  const relatedRaw = record.relatedUserIds
  let relatedUserIds: number[] | undefined
  if (relatedRaw !== undefined && relatedRaw !== null) {
    if (!Array.isArray(relatedRaw) || relatedRaw.some(id => typeof id !== 'number' || !Number.isSafeInteger(id) || id < 1)) {
      throw new Error('relatedUserIds must be an array of positive integers')
    }
    relatedUserIds = relatedRaw as number[]
  }
  return {
    connectionId,
    database,
    sql,
    comment,
    classify,
    execMode,
    estimateAffectRows,
    ...(rollbackSqlRaw !== undefined ? { rollbackSql: rollbackSqlRaw } : {}),
    ...(relatedUserIds !== undefined ? { relatedUserIds } : {}),
  }
}

/** Validate the DMS order row-count update body. */
function parseDmsOrderModifyRowsBody(text: string): DmsOrderModifyRowsRequest {
  const record = requireJsonObject(text)
  return {
    orderId: requirePositiveInt(record, 'orderId'),
    estimateAffectRows: requirePositiveInt(record, 'estimateAffectRows'),
  }
}

/** Validate the DMS order SQL update body. */
function parseDmsOrderModifySqlBody(text: string): DmsOrderModifySqlRequest {
  const record = requireJsonObject(text)
  return {
    orderId: requirePositiveInt(record, 'orderId'),
    sql: requireNonEmptyString(record, 'sql'),
  }
}

/** Validate a request body naming one DMS order id. */
function parseDmsOrderIdBody(text: string): DmsOrderIdRequest {
  const record = requireJsonObject(text)
  return { orderId: requirePositiveInt(record, 'orderId') }
}

/** Validate the DMS order close body. */
function parseDmsOrderCloseBody(text: string): DmsOrderCloseRequest {
  const record = requireJsonObject(text)
  return {
    orderId: requirePositiveInt(record, 'orderId'),
    message: requireNonEmptyString(record, 'message'),
  }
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
