/**
 * Host half of dsh-sqlboy: wires the use cases and the DBX gateway onto
 * HTTP routes of the DSH web server. The browser half (lib/client.js) calls
 * those routes from the conversation.
 *
 * Layering: this file is composition only. Domain rules live in ./domain, the
 * use cases in ./application, and every cordis/HTTP/MCP detail in
 * ./infrastructure.
 *
 * @module dsh-sqlboy
 */

import { randomUUID } from 'node:crypto'
import { DescribeColumns } from './application/describe-columns.js'
import { ExecuteSql } from './application/execute-sql.js'
import { DescribeSchema } from './application/describe-schema.js'
import { ListTargets } from './application/list-targets.js'
import { resolveConfig, MAX_ROWS_CEILING, type ResolvedDmsConfig } from './config.js'
import { CompositeSqlGateway } from './infrastructure/composite-sql-gateway.js'
import { createToolInvoker, inspectDbxTools } from './infrastructure/cordis/tool-invoker.js'
import { DbxSqlGateway } from './infrastructure/dbx/dbx-sql-gateway.js'
import { createCdpBrowserBridge } from './infrastructure/dms/cdp-browser-bridge.js'
import type { DmsBrowserBridge } from './infrastructure/dms/dms-browser-bridge.js'
import { DmsOrderGateway } from './infrastructure/dms/dms-order-gateway.js'
import { DmsSqlGateway } from './infrastructure/dms/dms-sql-gateway.js'
import { createEgoBrowserBridge, resolveEgoBrowserBinary } from './infrastructure/dms/ego-browser-bridge.js'
import { registerRoutes } from './infrastructure/http/routes.js'
import type { RouteServer } from './infrastructure/http/routes.js'
import { createSlsCliRunner } from './infrastructure/sls/sls-cli-runner.js'
import { SlsSqlGateway } from './infrastructure/sls/sls-sql-gateway.js'
import type { RunnerConfig } from './wire.js'

/**
 * Most tables one statement may name before the catalog lookups stop paying.
 * Each lookup is a query of its own, so a six-way join does not cost six
 * round trips on every run.
 */
const MAX_DESCRIBED_TABLES = 4

/** Tables one completion request may describe; a join bigger than this completes without columns. */
const MAX_COMPLETED_TABLES = 8

/** Default Chrome DevTools Protocol endpoint used when DMS CDP URL is omitted. */
const DEFAULT_DMS_CDP_URL = 'http://127.0.0.1:9222'

/** Choose the browser bridge matching the resolved DMS configuration. */
function resolveDmsBridge(dms: ResolvedDmsConfig): DmsBrowserBridge | null {
  if (!dms.enabled) return null
  if (dms.driver === 'cdp') {
    return createCdpBrowserBridge({
      cdpUrl: dms.cdpUrl ?? DEFAULT_DMS_CDP_URL,
      idleTimeoutMs: dms.idleTimeoutMs,
      queryTimeoutMs: dms.queryTimeoutMs,
    })
  }
  if (dms.driver === 'ego-browser') {
    return createEgoBrowserBridge({
      cliPath: dms.cliPath,
      idleTimeoutMs: dms.idleTimeoutMs,
      queryTimeoutMs: dms.queryTimeoutMs,
    })
  }
  if (dms.cdpUrl !== null) {
    return createCdpBrowserBridge({
      cdpUrl: dms.cdpUrl,
      idleTimeoutMs: dms.idleTimeoutMs,
      queryTimeoutMs: dms.queryTimeoutMs,
    })
  }
  if (resolveEgoBrowserBinary(dms.cliPath) !== null) {
    return createEgoBrowserBridge({
      cliPath: dms.cliPath,
      idleTimeoutMs: dms.idleTimeoutMs,
      queryTimeoutMs: dms.queryTimeoutMs,
    })
  }
  return createCdpBrowserBridge({
    cdpUrl: DEFAULT_DMS_CDP_URL,
    idleTimeoutMs: dms.idleTimeoutMs,
    queryTimeoutMs: dms.queryTimeoutMs,
  })
}

/** Cordis plugin name used by loader diagnostics. */
export const name = 'dsh-sqlboy'

/** The Host services this plugin needs. */
export const inject = ['webServer']

/** The slice of the cordis context this plugin uses. */
export interface SqlBoyContext {
  /** The DSH web server (service key 'webServer'). */
  readonly webServer: RouteServer
  /**
   * Resolve a service; used for the lazily loaded tool registry.
   * @param service - cordis service key.
   * @returns the service, or undefined when it is not loaded.
   */
  get(service: string): unknown
  /**
   * Tie a registration to this fiber's lifetime.
   * @param register - runs once, returns its disposer.
   * @param label - diagnostic label for the effect.
   */
  effect(register: () => (() => void) | undefined, label: string): void
}

/**
 * Load the plugin.
 * @param ctx - cordis context with the web server.
 * @param config - raw plugin config from the profile patch.
 */
export function apply(ctx: SqlBoyContext, config?: unknown): void {
  const resolved = resolveConfig(config)
  const invoker = createToolInvoker(ctx)
  const dbx = new DbxSqlGateway({ invoker, serverName: resolved.serverName })
  const slsRunner = resolved.sls.enabled
    ? createSlsCliRunner({ cliPath: resolved.sls.cliPath, timeoutMs: resolved.sls.timeoutMs })
    : null
  const sls = slsRunner !== null
    ? new SlsSqlGateway({
      runner: slsRunner,
      profile: resolved.sls.profile,
      region: resolved.sls.region,
      defaultTimeRange: resolved.sls.defaultTimeRange,
    })
    : null
  const dmsBridge = resolveDmsBridge(resolved.dms)
  const dms = dmsBridge !== null
    ? new DmsSqlGateway({
      bridge: dmsBridge,
      readOnly: resolved.dms.readOnly,
      prodOnly: resolved.dms.prodOnly,
      queryTimeoutMs: resolved.dms.queryTimeoutMs,
    })
    : null
  const dmsOrders = dmsBridge !== null && dms !== null && resolved.dms.changeOrder
    ? new DmsOrderGateway({
      bridge: dmsBridge,
      resolveDatabase: (connId, db, signal) => dms.resolveAuthorizedDatabase(connId, db, signal),
      queryTimeoutMs: resolved.dms.queryTimeoutMs,
    })
    : undefined
  const gateway = new CompositeSqlGateway({ dbx, sls, dms })
  const slsAvailable = slsRunner !== null && slsRunner.binary !== null
  const dmsAvailable = dmsBridge !== null && dmsBridge.available
  const executeSql = new ExecuteSql(gateway, {
    readOnly: resolved.readOnly,
    maxRows: resolved.maxRows,
    maxRowsCeiling: MAX_ROWS_CEILING,
    maxStatements: resolved.maxStatements,
    dmsReadOnly: resolved.dms.readOnly,
  })
  const listTargets = new ListTargets(gateway)
  const describeColumns = new DescribeColumns(gateway, {
    enabled: resolved.columnMetadata || resolved.dms.columnMetadata,
    maxTables: MAX_DESCRIBED_TABLES,
  })
  const describeSchema = new DescribeSchema(gateway, {
    enabled: resolved.completion,
    maxTables: MAX_COMPLETED_TABLES,
  })
  const runnerConfig: RunnerConfig = {
    // A fresh token per boot keeps a stale page from driving a restarted host.
    token: randomUUID(),
    serverName: resolved.serverName,
    readOnly: resolved.readOnly,
    maxRows: resolved.maxRows,
    maxRowsCeiling: MAX_ROWS_CEILING,
    maxStatements: resolved.maxStatements,
    columnMetadata: resolved.columnMetadata,
    completion: resolved.completion,
    defaultConnectionId: resolved.defaultConnectionId,
    defaultDatabase: resolved.defaultDatabase,
    sls: {
      enabled: resolved.sls.enabled,
      defaultProject: resolved.sls.defaultProject,
      defaultLogstore: resolved.sls.defaultLogstore,
      defaultTimeRange: resolved.sls.defaultTimeRange,
    },
    dms: {
      enabled: resolved.dms.enabled,
      driver: resolved.dms.driver,
      readOnly: resolved.dms.readOnly,
      columnMetadata: resolved.dms.columnMetadata,
      changeOrder: resolved.dms.changeOrder,
    },
  }
  ctx.effect(
    () => {
      const disposeRoutes = registerRoutes({
        server: ctx.webServer,
        executeSql,
        listTargets,
        describeColumns,
        describeSchema,
        tableDetails: gateway,
        health: () => {
          const dbxHealth = inspectDbxTools(ctx, resolved.serverName)
          return {
            ...dbxHealth,
            ok: dbxHealth.ok || slsAvailable || dmsAvailable,
            sls: {
              enabled: resolved.sls.enabled,
              available: slsAvailable,
              cliPath: slsRunner?.binary ?? null,
            },
            dms: {
              enabled: resolved.dms.enabled,
              available: dmsAvailable,
              driver: dmsBridge?.driver ?? null,
              changeOrder: resolved.dms.changeOrder,
            },
          }
        },
        desktopHandoff: gateway,
        ...(dmsOrders !== undefined ? { dmsOrders } : {}),
        config: runnerConfig,
      })
      return () => {
        disposeRoutes()
        void dmsBridge?.dispose()
      }
    },
    'dsh-sqlboy: HTTP routes',
  )
}
