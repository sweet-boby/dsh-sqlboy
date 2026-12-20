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
import { resolveConfig, MAX_ROWS_CEILING } from './config.js'
import { CompositeSqlGateway } from './infrastructure/composite-sql-gateway.js'
import { createToolInvoker, inspectDbxTools } from './infrastructure/cordis/tool-invoker.js'
import { DbxSqlGateway } from './infrastructure/dbx/dbx-sql-gateway.js'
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
  const gateway = new CompositeSqlGateway({ dbx, sls })
  const slsAvailable = slsRunner !== null && slsRunner.binary !== null
  const executeSql = new ExecuteSql(gateway, {
    readOnly: resolved.readOnly,
    maxRows: resolved.maxRows,
    maxRowsCeiling: MAX_ROWS_CEILING,
    maxStatements: resolved.maxStatements,
  })
  const listTargets = new ListTargets(gateway)
  const describeColumns = new DescribeColumns(gateway, {
    enabled: resolved.columnMetadata,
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
  }
  ctx.effect(
    () => registerRoutes({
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
          ok: dbxHealth.ok || slsAvailable,
          sls: {
            enabled: resolved.sls.enabled,
            available: slsAvailable,
            cliPath: slsRunner?.binary ?? null,
          },
        }
      },
      desktopHandoff: gateway,
      config: runnerConfig,
    }),
    'dsh-sqlboy: HTTP routes',
  )
}
