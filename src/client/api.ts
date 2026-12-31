/**
 * Browser-side client for the Host routes. One module owns the fetch calls,
 * the token header, and the loading of bootstrap facts, so the card code never
 * touches the wire shape itself.
 *
 * When a DSH Host restarts and rotates its per-boot token, authorized calls
 * transparently invalidate the cached config, fetch the fresh token, and retry
 * once before surfacing an auth error.
 *
 * @module dsh-sqlboy/client/api
 */

import type { DmsOrderStatusFilter } from '../domain/dms-order.js'
import {
  COLUMNS_PATH, CONFIG_PATH, CONNECTIONS_PATH, DATABASES_PATH,
  DMS_ORDER_CLOSE_PATH, DMS_ORDER_CONFIRM_INFO_PATH, DMS_ORDER_CREATE_PATH,
  DMS_ORDER_DETAIL_PATH, DMS_ORDER_LIST_PATH, DMS_ORDER_META_PATH, DMS_ORDER_MODIFY_ROWS_PATH,
  DMS_ORDER_MODIFY_SQL_PATH, DMS_ORDER_SUBMIT_PATH, DMS_ORDER_USERS_PATH,
  EXECUTE_PATH, HEALTH_PATH, OPEN_IN_DBX_PATH, OPEN_TABLE_IN_DBX_PATH,
  SCHEMA_PATH, TABLE_DETAILS_PATH, TOKEN_HEADER,
} from '../wire.js'
import type {
  ActionPayload, ColumnsPayload, ColumnsRequestBody, ConnectionsPayload, DatabasesPayload,
  DmsOrderActionPayload, DmsOrderCloseRequest, DmsOrderConfirmInfoPayload,
  DmsOrderCreatePayload, DmsOrderCreateRequest, DmsOrderDetailPayload,
  DmsOrderListPayload, DmsOrderMetaPayload, DmsOrderModifyRowsRequest, DmsOrderModifySqlRequest,
  DmsOrderUsersPayload, ExecutePayload, ExecuteRequestBody, HealthPayload,
  OpenInDbxRequest, OpenTableInDbxRequest, RunnerConfig, SchemaPayload,
  SchemaRequestBody, TableDetailsPayload, TableDetailsRequest,
} from '../wire.js'

/** Cached bootstrap facts for this page; invalidated on 401/403 or explicit refresh. */
let cached: Promise<RunnerConfig> | null = null

/** Clear cached bootstrap facts so the next request fetches a fresh Host token. */
export function invalidateRunnerConfig(): void {
  cached = null
}

/**
 * Fetch bootstrap facts once per page (or after invalidation).
 * @returns the runner configuration.
 * @throws Error when the Host half is not installed or not loaded.
 */
export function runnerConfig(): Promise<RunnerConfig> {
  cached ??= fetch(CONFIG_PATH, { credentials: 'same-origin', headers: { accept: 'application/json' } })
    .then(async response => {
      if (!response.ok) throw new Error('dsh-sqlboy: config request failed with ' + String(response.status))
      return await response.json() as RunnerConfig
    })
    .catch(error => {
      // A failed read must not poison the page: the next card retries.
      cached = null
      throw error
    })
  return cached
}

/** Attach the per-boot token to a request. */
async function authorizedHeaders(extra?: Record<string, string>): Promise<Record<string, string>> {
  const config = await runnerConfig()
  return { [TOKEN_HEADER]: config.token, accept: 'application/json', ...extra }
}

/**
 * Issue a same-origin authorized fetch. On 401/403 (stale per-boot token after
 * a Host restart), refresh /config.json once and replay the request.
 */
async function authorizedFetch(
  url: string,
  options: {
    readonly method?: string
    readonly body?: string
    readonly contentType?: string
    readonly signal?: AbortSignal
  } = {},
): Promise<Response> {
  const run = async (): Promise<Response> => {
    const extra = options.contentType === undefined ? undefined : { 'content-type': options.contentType }
    const init: RequestInit = {
      credentials: 'same-origin',
      headers: await authorizedHeaders(extra),
      ...(options.method === undefined ? {} : { method: options.method }),
      ...(options.body === undefined ? {} : { body: options.body }),
      ...(options.signal === undefined ? {} : { signal: options.signal }),
    }
    return await fetch(url, init)
  }
  const first = await run()
  if ((first.status === 401 || first.status === 403) && options.signal?.aborted !== true) {
    invalidateRunnerConfig()
    try {
      return await run()
    } catch {
      return first
    }
  }
  return first
}

/** Safely parse a JSON payload or synthesize a classified gateway failure. */
async function parseJsonPayload<T>(response: Response): Promise<T | { readonly ok: false; readonly failure: { readonly code: 'gateway-error' | 'unauthorized'; readonly detail: string } }> {
  try {
    const parsed: unknown = await response.json()
    if (typeof parsed === 'object' && parsed !== null) return parsed as T
  } catch {
    // Non-JSON body (e.g. proxy 502/504 HTML or empty response).
  }
  if (response.status === 401 || response.status === 403) {
    return { ok: false, failure: { code: 'unauthorized', detail: 'HTTP ' + String(response.status) } }
  }
  return { ok: false, failure: { code: 'gateway-error', detail: 'HTTP ' + String(response.status) } }
}

/**
 * List connections.
 * @returns the connections payload.
 */
export async function listConnections(): Promise<ConnectionsPayload> {
  const response = await authorizedFetch(CONNECTIONS_PATH)
  return await parseJsonPayload<ConnectionsPayload>(response)
}

/** How long a successful database listing stays fresh before automatic re-fetch. */
const DATABASES_TTL_MS = 30_000

/** Per-connection successful database listings. */
const databasesCache = new Map<string, { readonly payload: DatabasesPayload; readonly fetchedAt: number }>()

/** Shared in-flight database listing promises so parallel cards do not stampede. */
const databasesInFlight = new Map<string, Promise<DatabasesPayload>>()

/**
 * Clear cached database listings for one connection or all connections.
 * @param connectionId - optional connection id to clear; omit to clear all.
 */
export function invalidateDatabasesCache(connectionId?: string): void {
  if (connectionId === undefined) {
    databasesCache.clear()
    return
  }
  databasesCache.delete(connectionId)
}

/**
 * List databases on one connection, deduplicating concurrent requests and
 * caching successful payloads for a short window.
 * @param connectionId - connection to inspect.
 * @returns the databases payload.
 */
export async function listDatabases(connectionId: string): Promise<DatabasesPayload> {
  const hit = databasesCache.get(connectionId)
  if (hit !== undefined && Date.now() - hit.fetchedAt < DATABASES_TTL_MS) {
    return hit.payload
  }
  const existing = databasesInFlight.get(connectionId)
  if (existing !== undefined) return await existing

  const url = DATABASES_PATH + '?connectionId=' + encodeURIComponent(connectionId)
  const request = authorizedFetch(url)
    .then(response => parseJsonPayload<DatabasesPayload>(response))
    .then(payload => {
      if (payload.ok) databasesCache.set(connectionId, { payload, fetchedAt: Date.now() })
      else databasesCache.delete(connectionId)
      return payload
    })
    .finally(() => {
      if (databasesInFlight.get(connectionId) === request) {
        databasesInFlight.delete(connectionId)
      }
    })
  databasesInFlight.set(connectionId, request)
  return await request
}

/**
 * Read Host tool registry and DBX MCP readiness.
 * @returns the health snapshot, or null when the Host predates this route.
 */
export async function readHealth(): Promise<HealthPayload | null> {
  try {
    const response = await authorizedFetch(HEALTH_PATH)
    if (!response.ok) return null
    return await response.json() as HealthPayload
  } catch {
    return null
  }
}

/**
 * Ask the Host which columns the statement's tables declare.
 * @param body - executed source and its target.
 * @param signal - cancellation when the card is disposed or runs again.
 * @returns the catalog entries, possibly empty.
 */
export async function describeColumns(body: ColumnsRequestBody, signal: AbortSignal): Promise<ColumnsPayload> {
  const response = await authorizedFetch(COLUMNS_PATH, {
    method: 'POST',
    contentType: 'application/json',
    body: JSON.stringify(body),
    signal,
  })
  if (!response.ok) {
    // A Host half that predates this route answers 404/405: say so rather than
    // leaving the headers plain with no explanation.
    return { ok: false, failure: { code: 'gateway-error', detail: 'HTTP ' + String(response.status) } }
  }
  return await parseJsonPayload<ColumnsPayload>(response)
}

/**
 * Ask the Host for completion catalog facts.
 * @param body - target, plus the tables to describe (empty for the table listing).
 * @param signal - cancellation when the editor closes.
 * @returns the catalog payload.
 */
export async function describeSchema(body: SchemaRequestBody, signal: AbortSignal): Promise<SchemaPayload> {
  const response = await authorizedFetch(SCHEMA_PATH, {
    method: 'POST',
    contentType: 'application/json',
    body: JSON.stringify(body),
    signal,
  })
  if (!response.ok) {
    return { ok: false, failure: { code: 'gateway-error', detail: 'HTTP ' + String(response.status) } }
  }
  return await parseJsonPayload<SchemaPayload>(response)
}

/**
 * Run one SQL block.
 * @param body - SQL, target, and row ceiling.
 * @param signal - cancellation when the card is disposed or the run is cancelled.
 * @returns the execution payload.
 */
export async function executeSql(body: ExecuteRequestBody, signal: AbortSignal): Promise<ExecutePayload> {
  const response = await authorizedFetch(EXECUTE_PATH, {
    method: 'POST',
    contentType: 'application/json',
    body: JSON.stringify(body),
    signal,
  })
  return await parseJsonPayload<ExecutePayload>(response)
}

/**
 * Execute SQL in the DBX desktop application UI and focus results there.
 * @param body - SQL, connection, and optional database.
 * @param signal - cancellation signal.
 * @returns action outcome.
 */
export async function openInDbx(body: OpenInDbxRequest, signal?: AbortSignal): Promise<ActionPayload> {
  const response = await authorizedFetch(OPEN_IN_DBX_PATH, {
    method: 'POST',
    contentType: 'application/json',
    body: JSON.stringify(body),
    ...(signal === undefined ? {} : { signal }),
  })
  if (response.status === 404 || response.status === 405) {
    return { ok: false, failure: { code: 'tool-unavailable', detail: 'HTTP ' + String(response.status) } }
  }
  return await parseJsonPayload<ActionPayload>(response)
}

/**
 * Open a table inside the DBX desktop application UI.
 * @param body - connection, optional database, and table name.
 * @param signal - cancellation signal.
 * @returns action outcome.
 */
export async function openTableInDbx(body: OpenTableInDbxRequest, signal?: AbortSignal): Promise<ActionPayload> {
  const response = await authorizedFetch(OPEN_TABLE_IN_DBX_PATH, {
    method: 'POST',
    contentType: 'application/json',
    body: JSON.stringify(body),
    ...(signal === undefined ? {} : { signal }),
  })
  if (response.status === 404 || response.status === 405) {
    return { ok: false, failure: { code: 'tool-unavailable', detail: 'HTTP ' + String(response.status) } }
  }
  return await parseJsonPayload<ActionPayload>(response)
}

export type TableDetailsResponse = TableDetailsPayload | { readonly ok: false; readonly reason: 'host-route-unavailable' }

/** Read one table's metadata without replacing the current query result. */
export async function readTableDetails(body: TableDetailsRequest, signal: AbortSignal): Promise<TableDetailsResponse> {
  const response = await authorizedFetch(TABLE_DETAILS_PATH, {
    method: 'POST',
    contentType: 'application/json',
    body: JSON.stringify(body),
    signal,
  })
  if (response.status === 404 || response.status === 405) return { ok: false, reason: 'host-route-unavailable' }
  if (!response.ok) return { ok: false, failure: { code: 'gateway-error', detail: 'HTTP ' + String(response.status) } }
  return await response.json() as TableDetailsPayload
}

/**
 * Load dynamic classify and execution-mode options for DMS data change orders.
 * @param signal - optional cancellation signal.
 * @returns the order metadata payload.
 */
export async function fetchDmsOrderMeta(signal?: AbortSignal): Promise<DmsOrderMetaPayload> {
  const response = await authorizedFetch(DMS_ORDER_META_PATH, {
    ...(signal === undefined ? {} : { signal }),
  })
  return await parseJsonPayload<DmsOrderMetaPayload>(response)
}

/**
 * Search DMS users for the order's related-user list.
 * @param query - name or account fragment.
 * @param signal - optional cancellation signal.
 * @returns matching users.
 */
export async function searchDmsOrderUsers(query: string, signal?: AbortSignal): Promise<DmsOrderUsersPayload> {
  const url = DMS_ORDER_USERS_PATH + '?q=' + encodeURIComponent(query)
  const response = await authorizedFetch(url, {
    ...(signal === undefined ? {} : { signal }),
  })
  return await parseJsonPayload<DmsOrderUsersPayload>(response)
}

/**
 * Create a DMS data change draft order and trigger precheck.
 * @param body - validated order creation request.
 * @param signal - optional cancellation signal.
 * @returns created order id and detail URL.
 */
export async function createDmsOrder(body: DmsOrderCreateRequest, signal?: AbortSignal): Promise<DmsOrderCreatePayload> {
  const response = await authorizedFetch(DMS_ORDER_CREATE_PATH, {
    method: 'POST',
    contentType: 'application/json',
    body: JSON.stringify(body),
    ...(signal === undefined ? {} : { signal }),
  })
  return await parseJsonPayload<DmsOrderCreatePayload>(response)
}

/**
 * Fetch live status and precheck items for a DMS data change order.
 * @param orderId - DMS order id.
 * @param signal - optional cancellation signal.
 * @returns order summary payload.
 */
export async function fetchDmsOrderDetail(orderId: number, signal?: AbortSignal): Promise<DmsOrderDetailPayload> {
  const url = DMS_ORDER_DETAIL_PATH + '?orderId=' + encodeURIComponent(String(orderId))
  const response = await authorizedFetch(url, {
    ...(signal === undefined ? {} : { signal }),
  })
  return await parseJsonPayload<DmsOrderDetailPayload>(response)
}

/**
 * Update the estimated affected rows on a draft DMS data change order.
 * @param body - order id and updated positive row estimate.
 * @param signal - optional cancellation signal.
 * @returns action outcome.
 */
export async function modifyDmsOrderRows(body: DmsOrderModifyRowsRequest, signal?: AbortSignal): Promise<DmsOrderActionPayload> {
  const response = await authorizedFetch(DMS_ORDER_MODIFY_ROWS_PATH, {
    method: 'POST',
    contentType: 'application/json',
    body: JSON.stringify(body),
    ...(signal === undefined ? {} : { signal }),
  })
  return await parseJsonPayload<DmsOrderActionPayload>(response)
}

/**
 * Replace the SQL of a draft DMS data change order and retry precheck.
 * @param body - order id and revised SQL text.
 * @param signal - optional cancellation signal.
 * @returns action outcome.
 */
export async function modifyDmsOrderSql(body: DmsOrderModifySqlRequest, signal?: AbortSignal): Promise<DmsOrderActionPayload> {
  const response = await authorizedFetch(DMS_ORDER_MODIFY_SQL_PATH, {
    method: 'POST',
    contentType: 'application/json',
    body: JSON.stringify(body),
    ...(signal === undefined ? {} : { signal }),
  })
  return await parseJsonPayload<DmsOrderActionPayload>(response)
}

/**
 * Read DMS approval confirmation counts before submitting a draft order.
 * @param orderId - DMS order id.
 * @param signal - optional cancellation signal.
 * @returns confirmation summary payload.
 */
export async function fetchDmsOrderConfirmInfo(orderId: number, signal?: AbortSignal): Promise<DmsOrderConfirmInfoPayload> {
  const url = DMS_ORDER_CONFIRM_INFO_PATH + '?orderId=' + encodeURIComponent(String(orderId))
  const response = await authorizedFetch(url, {
    ...(signal === undefined ? {} : { signal }),
  })
  return await parseJsonPayload<DmsOrderConfirmInfoPayload>(response)
}

/**
 * Submit a precheck-passed DMS draft order for approval.
 * @param orderId - DMS order id.
 * @param signal - optional cancellation signal.
 * @returns action outcome.
 */
export async function submitDmsOrderApproval(orderId: number, signal?: AbortSignal): Promise<DmsOrderActionPayload> {
  const response = await authorizedFetch(DMS_ORDER_SUBMIT_PATH, {
    method: 'POST',
    contentType: 'application/json',
    body: JSON.stringify({ orderId }),
    ...(signal === undefined ? {} : { signal }),
  })
  return await parseJsonPayload<DmsOrderActionPayload>(response)
}

/**
 * Close a draft DMS data change order.
 * @param body - order id and close reason.
 * @param signal - optional cancellation signal.
 * @returns action outcome.
 */
export async function closeDmsOrder(body: DmsOrderCloseRequest, signal?: AbortSignal): Promise<DmsOrderActionPayload> {
  const response = await authorizedFetch(DMS_ORDER_CLOSE_PATH, {
    method: 'POST',
    contentType: 'application/json',
    body: JSON.stringify(body),
    ...(signal === undefined ? {} : { signal }),
  })
  return await parseJsonPayload<DmsOrderActionPayload>(response)
}

/**
 * List orders submitted by the current DMS user (`AS_COMMITTER`).
 * @param params - optional pagination, status, type, and keyword filters.
 * @param signal - optional cancellation signal.
 * @returns paginated order list payload.
 */
export async function fetchDmsOrderList(
  params: {
    readonly pageNumber?: number
    readonly pageSize?: number
    readonly orderStatus?: DmsOrderStatusFilter
    readonly onlyDataChange?: boolean
    readonly searchContent?: string
  } = {},
  signal?: AbortSignal,
): Promise<DmsOrderListPayload> {
  const search = new URLSearchParams()
  if (params.pageNumber !== undefined) search.set('pageNumber', String(params.pageNumber))
  if (params.pageSize !== undefined) search.set('pageSize', String(params.pageSize))
  if (params.orderStatus !== undefined) search.set('orderStatus', params.orderStatus)
  if (params.onlyDataChange !== undefined) search.set('onlyDataChange', String(params.onlyDataChange))
  if (params.searchContent !== undefined && params.searchContent.trim().length > 0) {
    search.set('searchContent', params.searchContent.trim())
  }
  const query = search.toString()
  const url = query.length > 0 ? DMS_ORDER_LIST_PATH + '?' + query : DMS_ORDER_LIST_PATH
  const response = await authorizedFetch(url, {
    ...(signal === undefined ? {} : { signal }),
  })
  return await parseJsonPayload<DmsOrderListPayload>(response)
}
