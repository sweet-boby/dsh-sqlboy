/**
 * The HTTP contract between this plugin's Host half and its browser half.
 * Types only: both halves import this module, so a field cannot drift between
 * the producer and the consumer.
 *
 * @module dsh-sqlboy/wire
 */

import type { ColumnMeta } from './domain/column-meta.js'
import type {
  DmsCreateOrderInput, DmsOrderListPage, DmsOrderMetadata, DmsOrderSubmitConfirmInfo, DmsOrderSummary, DmsOrderUser,
} from './domain/dms-order.js'
import type { ConnectionTarget, ResultSet, SqlFailure, SqlFailureCode } from './domain/result-set.js'
import type { TableInfo } from './domain/table-meta.js'

/** Path the browser reads runner facts and its request token from. */
export const CONFIG_PATH = '/dsh-sqlboy/config.json'
/** Path that lists targetable connections. */
export const CONNECTIONS_PATH = '/dsh-sqlboy/connections'
/** Path that lists databases on one connection. */
export const DATABASES_PATH = '/dsh-sqlboy/databases'
/** Path that runs one SQL code block. */
export const EXECUTE_PATH = '/dsh-sqlboy/execute'
/** Path that describes the columns of a statement's tables. */
export const COLUMNS_PATH = '/dsh-sqlboy/columns'
/** Path that serves the catalog facts the editor's completion list uses. */
export const SCHEMA_PATH = '/dsh-sqlboy/schema'
/** Header carrying the per-boot request token. */
export const TOKEN_HEADER = 'x-dsh-sqlboy-token'

/** Bootstrap facts the card needs before it can offer a run. */
export interface RunnerConfig {
  /** Per-boot token every authorized request must carry. */
  readonly token: string
  /** MCP server namespace the Host half calls. */
  readonly serverName: string
  /** Whether only read statements run. */
  readonly readOnly: boolean
  /** Rows requested when the card does not choose. */
  readonly maxRows: number
  /** Highest row ceiling the card may request. */
  readonly maxRowsCeiling: number
  /** Statements allowed in one code block. */
  readonly maxStatements: number
  /** Whether result headers may be enriched from the catalog. */
  readonly columnMetadata: boolean
  /** Whether the editor may complete table and column names from the catalog. */
  readonly completion: boolean
  /** Connection preselected in the card, when configured. */
  readonly defaultConnectionId: string | null
  /** Database preselected in the card, when configured. */
  readonly defaultDatabase: string | null
  /** Aliyun SLS defaults advertised to the card. */
  readonly sls?: {
    readonly enabled: boolean
    readonly defaultProject: string | null
    readonly defaultLogstore: string | null
    readonly defaultTimeRange: string
  } | undefined
  /** Aliyun DMS settings advertised to the card. */
  readonly dms?: {
    readonly enabled: boolean
    readonly driver: 'auto' | 'cdp' | 'ego-browser'
    readonly readOnly: boolean
    readonly columnMetadata: boolean
    readonly changeOrder: boolean
  } | undefined
}

/** Non-fatal warning from one gateway that failed during partial connection discovery. */
export interface ConnectionWarning {
  readonly source: 'dbx' | 'sls' | 'dms'
  readonly code: SqlFailureCode
  readonly detail: string
}

/** Connections response. */
export type ConnectionsPayload =
  | {
    readonly ok: true
    readonly targets: readonly ConnectionTarget[]
    readonly warnings?: readonly ConnectionWarning[] | undefined
  }
  | { readonly ok: false; readonly failure: SqlFailure }

/** Databases response. */
export type DatabasesPayload =
  | { readonly ok: true; readonly databases: readonly string[] }
  | { readonly ok: false; readonly failure: SqlFailure }

/** Execute response. */
export type ExecutePayload =
  | { readonly ok: true; readonly result: ResultSet }
  | { readonly ok: false; readonly failure: SqlFailure }

/** Columns response. */
export type ColumnsPayload =
  | {
    readonly ok: true
    readonly columns: readonly ColumnMeta[]
    /** Tables the statement named, so an empty answer can be explained. */
    readonly attempted: number
    /** Verbatim text from each table the catalog could not describe. */
    readonly failures: readonly string[]
  }
  | { readonly ok: false; readonly failure: SqlFailure }

/** Completion catalog response. */
export type SchemaPayload =
  | {
    readonly ok: true
    /** Tables of the database, when the request asked for the listing. */
    readonly tables: readonly TableInfo[]
    /** Columns of the requested tables. */
    readonly columns: readonly ColumnMeta[]
    /** Verbatim text from each lookup that failed. */
    readonly failures: readonly string[]
  }
  | { readonly ok: false; readonly failure: SqlFailure }

/** Completion catalog request body. */
export interface SchemaRequestBody {
  /** Target connection id. */
  readonly connectionId: string
  /** Database to read, or null for the connection default. */
  readonly database: string | null
  /** Tables to describe; empty asks for the database's table listing. */
  readonly tables: readonly string[]
}

/** Columns request body. */
export interface ColumnsRequestBody {
  /** Source that was executed, used to find the tables it names. */
  readonly sql: string
  /** Connection the source ran on. */
  readonly connectionId: string
  /** Database the source ran in, or null for the connection default. */
  readonly database: string | null
}

/** Execute request body. */
export interface ExecuteRequestBody {
  /** SQL source from the code block. */
  readonly sql: string
  /** Target connection id. */
  readonly connectionId: string
  /** Database to select, or null for the connection default. */
  readonly database: string | null
  /** Row ceiling chosen by the card, or null for the runner default. */
  readonly maxRows: number | null
  /** Optional SLS time-range expression (e.g. `last_1h` or `now-2h~now`). */
  readonly timeRange?: string | null | undefined
  /** Optional SLS log topic filter. */
  readonly topic?: string | null | undefined
  /** Optional SLS Dedicated SQL (`--power-sql`) flag. */
  readonly powerSql?: boolean | null | undefined
}

/** Read-only metadata for one table selected from a query result. */
export const TABLE_DETAILS_PATH = '/dsh-sqlboy/table-details'
/** Path that reports Host tool registry and DBX MCP readiness. */
export const HEALTH_PATH = '/dsh-sqlboy/health'
/** Path that runs SQL in the DBX desktop app UI. */
export const OPEN_IN_DBX_PATH = '/dsh-sqlboy/open-in-dbx'
/** Path that opens a table in the DBX desktop app UI. */
export const OPEN_TABLE_IN_DBX_PATH = '/dsh-sqlboy/open-table-in-dbx'

export interface TableDetailsRequest {
  readonly connectionId: string
  readonly database: string | null
  readonly table: string
}

export type TableDetailsPart<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly detail: string }

export type TableDetailsPayload = { readonly ok: true;
  readonly columns: TableDetailsPart<readonly ColumnMeta[]>;
  readonly ddl: TableDetailsPart<{ readonly text: string; readonly truncated: boolean } | null>;
} | { readonly ok: false; readonly failure: SqlFailure }

/** Diagnostic snapshot of Host tool availability for the configured DBX server. */
export interface HealthPayload {
  readonly ok: boolean
  readonly toolsService: boolean
  readonly serverName: string
  readonly registeredTools: readonly string[]
  readonly missingCoreTools: readonly string[]
  readonly desktopHandoffAvailable: boolean
  readonly sls?: {
    readonly enabled: boolean
    readonly available: boolean
    readonly cliPath: string | null
  } | undefined
  readonly dms?: {
    readonly enabled: boolean
    readonly available: boolean
    readonly driver: string | null
    readonly changeOrder: boolean
  } | undefined
}

/** Request body for running SQL inside the DBX desktop application. */
export interface OpenInDbxRequest {
  readonly sql: string
  readonly connectionId: string
  readonly database: string | null
}

/** Request body for opening a table inside the DBX desktop application. */
export interface OpenTableInDbxRequest {
  readonly connectionId: string
  readonly database: string | null
  readonly table: string
}

/** Generic response for one-shot desktop handoff actions. */
export type ActionPayload =
  | { readonly ok: true; readonly detail: string }
  | { readonly ok: false; readonly failure: SqlFailure }

/** Path returning DMS data change order classify and exec-mode options. */
export const DMS_ORDER_META_PATH = '/dsh-sqlboy/dms-order/meta'
/** Path searching DMS users for order stakeholders. */
export const DMS_ORDER_USERS_PATH = '/dsh-sqlboy/dms-order/users'
/** Path creating a draft DMS data change order and starting precheck. */
export const DMS_ORDER_CREATE_PATH = '/dsh-sqlboy/dms-order/create'
/** Path returning one DMS data change order detail and precheck checks. */
export const DMS_ORDER_DETAIL_PATH = '/dsh-sqlboy/dms-order/detail'
/** Path updating estimated affected rows on a draft DMS order. */
export const DMS_ORDER_MODIFY_ROWS_PATH = '/dsh-sqlboy/dms-order/modify-rows'
/** Path updating execution SQL on a draft DMS order and retrying precheck. */
export const DMS_ORDER_MODIFY_SQL_PATH = '/dsh-sqlboy/dms-order/modify-sql'
/** Path returning pre-approval submission summary info for a DMS order. */
export const DMS_ORDER_CONFIRM_INFO_PATH = '/dsh-sqlboy/dms-order/confirm-info'
/** Path submitting a prechecked DMS order for workflow approval. */
export const DMS_ORDER_SUBMIT_PATH = '/dsh-sqlboy/dms-order/submit'
/** Path closing a draft DMS order. */
export const DMS_ORDER_CLOSE_PATH = '/dsh-sqlboy/dms-order/close'
/** Path listing DMS data change orders submitted by the current user. */
export const DMS_ORDER_LIST_PATH = '/dsh-sqlboy/dms-order/list'

/** DMS change order metadata response. */
export type DmsOrderMetaPayload =
  | { readonly ok: true; readonly metadata: DmsOrderMetadata }
  | { readonly ok: false; readonly failure: SqlFailure }

/** DMS user search response. */
export type DmsOrderUsersPayload =
  | { readonly ok: true; readonly users: readonly DmsOrderUser[] }
  | { readonly ok: false; readonly failure: SqlFailure }

/** Request body for creating a DMS data change order. */
export type DmsOrderCreateRequest = DmsCreateOrderInput

/** Response after creating a draft DMS data change order. */
export type DmsOrderCreatePayload =
  | { readonly ok: true; readonly orderId: number; readonly detailUrl: string }
  | { readonly ok: false; readonly failure: SqlFailure }

/** Response carrying one DMS data change order summary and precheck items. */
export type DmsOrderDetailPayload =
  | { readonly ok: true; readonly order: DmsOrderSummary }
  | { readonly ok: false; readonly failure: SqlFailure }

/** Request body for updating estimated affected rows on a draft DMS order. */
export interface DmsOrderModifyRowsRequest {
  readonly orderId: number
  readonly estimateAffectRows: number
}

/** Request body for updating SQL and retrying precheck on a draft DMS order. */
export interface DmsOrderModifySqlRequest {
  readonly orderId: number
  readonly sql: string
}

/** Response carrying confirmation summary counts before submitting approval. */
export type DmsOrderConfirmInfoPayload =
  | { readonly ok: true; readonly confirmInfo: DmsOrderSubmitConfirmInfo }
  | { readonly ok: false; readonly failure: SqlFailure }

/** Request body naming one DMS data change order. */
export interface DmsOrderIdRequest {
  readonly orderId: number
}

/** Request body for closing a draft DMS data change order. */
export interface DmsOrderCloseRequest {
  readonly orderId: number
  readonly message: string
}

/** Generic response for mutating DMS data change order actions. */
export type DmsOrderActionPayload =
  | { readonly ok: true }
  | { readonly ok: false; readonly failure: SqlFailure }

/** Paginated response listing orders submitted by the signed-in DMS user. */
export type DmsOrderListPayload =
  | { readonly ok: true; readonly page: DmsOrderListPage }
  | { readonly ok: false; readonly failure: SqlFailure }
