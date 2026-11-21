/**
 * Browser-side client for the Host routes. One module owns the fetch calls,
 * the token header, and the loading of bootstrap facts, so the card code never
 * touches the wire shape itself.
 *
 * @module dsh-sqlboy/client/api
 */

import {
  COLUMNS_PATH, CONFIG_PATH, CONNECTIONS_PATH, DATABASES_PATH, EXECUTE_PATH, SCHEMA_PATH, TABLE_DETAILS_PATH, TOKEN_HEADER,
} from '../wire.js'
import type {
  ColumnsPayload, ColumnsRequestBody, ConnectionsPayload, DatabasesPayload, ExecutePayload,
  ExecuteRequestBody, RunnerConfig, SchemaPayload, SchemaRequestBody, TableDetailsPayload, TableDetailsRequest,
} from '../wire.js'

/** Cached bootstrap facts for this page; a reload re-reads the token. */
let cached: Promise<RunnerConfig> | null = null

/**
 * Fetch bootstrap facts once per page.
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
async function authorizedHeaders(): Promise<Record<string, string>> {
  const config = await runnerConfig()
  return { [TOKEN_HEADER]: config.token, accept: 'application/json' }
}

/**
 * List connections.
 * @returns the connections payload.
 */
export async function listConnections(): Promise<ConnectionsPayload> {
  const response = await fetch(CONNECTIONS_PATH, {
    credentials: 'same-origin',
    headers: await authorizedHeaders(),
  })
  return await response.json() as ConnectionsPayload
}

/**
 * List databases on one connection.
 * @param connectionId - connection to inspect.
 * @returns the databases payload.
 */
export async function listDatabases(connectionId: string): Promise<DatabasesPayload> {
  const url = DATABASES_PATH + '?connectionId=' + encodeURIComponent(connectionId)
  const response = await fetch(url, { credentials: 'same-origin', headers: await authorizedHeaders() })
  return await response.json() as DatabasesPayload
}

/**
 * Ask the Host which columns the statement's tables declare.
 * @param body - executed source and its target.
 * @param signal - cancellation when the card is disposed or runs again.
 * @returns the catalog entries, possibly empty.
 */
export async function describeColumns(body: ColumnsRequestBody, signal: AbortSignal): Promise<ColumnsPayload> {
  const headers = { ...await authorizedHeaders(), 'content-type': 'application/json' }
  const response = await fetch(COLUMNS_PATH, {
    method: 'POST',
    credentials: 'same-origin',
    headers,
    body: JSON.stringify(body),
    signal,
  })
  if (!response.ok) {
    // A Host half that predates this route answers 404/405: say so rather than
    // leaving the headers plain with no explanation.
    return { ok: false, failure: { code: 'gateway-error', detail: 'HTTP ' + String(response.status) } }
  }
  return await response.json() as ColumnsPayload
}

/**
 * Ask the Host for completion catalog facts.
 * @param body - target, plus the tables to describe (empty for the table listing).
 * @param signal - cancellation when the editor closes.
 * @returns the catalog payload.
 */
export async function describeSchema(body: SchemaRequestBody, signal: AbortSignal): Promise<SchemaPayload> {
  const headers = { ...await authorizedHeaders(), 'content-type': 'application/json' }
  const response = await fetch(SCHEMA_PATH, {
    method: 'POST',
    credentials: 'same-origin',
    headers,
    body: JSON.stringify(body),
    signal,
  })
  if (!response.ok) {
    return { ok: false, failure: { code: 'gateway-error', detail: 'HTTP ' + String(response.status) } }
  }
  return await response.json() as SchemaPayload
}

/**
 * Run one SQL block.
 * @param body - SQL, target, and row ceiling.
 * @param signal - cancellation when the card is disposed or the run is cancelled.
 * @returns the execution payload.
 */
export async function executeSql(body: ExecuteRequestBody, signal: AbortSignal): Promise<ExecutePayload> {
  const headers = { ...await authorizedHeaders(), 'content-type': 'application/json' }
  const response = await fetch(EXECUTE_PATH, {
    method: 'POST',
    credentials: 'same-origin',
    headers,
    body: JSON.stringify(body),
    signal,
  })
  return await response.json() as ExecutePayload
}

export type TableDetailsResponse = TableDetailsPayload | { readonly ok: false; readonly reason: 'host-route-unavailable' }

/** Read one table's metadata without replacing the current query result. */
export async function readTableDetails(body: TableDetailsRequest, signal: AbortSignal): Promise<TableDetailsResponse> {
  const headers = { ...await authorizedHeaders(), 'content-type': 'application/json' }
  const response = await fetch(TABLE_DETAILS_PATH, {
    method: 'POST', credentials: 'same-origin', headers, signal,
    body: JSON.stringify(body),
  })
  if (response.status === 404 || response.status === 405) return { ok: false, reason: 'host-route-unavailable' }
  if (!response.ok) return { ok: false, failure: { code: 'gateway-error', detail: 'HTTP ' + String(response.status) } }
  return await response.json() as TableDetailsPayload
}
