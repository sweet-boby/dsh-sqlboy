/**
 * Aliyun DMS Data Change Order gateway (`DC_COMMON` + `TEXT`) executing
 * authenticated same-origin requests inside the `dms.aliyun.com` order page.
 *
 * Read-only calls perform one silent `forceReload` retry when auth/token expiry
 * is detected. Mutating calls never auto-retry.
 *
 * @module dsh-sqlboy/infrastructure/dms/dms-order-gateway
 */

import { GatewayError } from '../../application/ports.js'
import {
  type DmsCreateOrderInput,
  dmsOrderDetailUrl,
  type DmsOrderListPage,
  type DmsOrderMetadata,
  type DmsOrderStatusFilter,
  type DmsOrderSubmitConfirmInfo,
  type DmsOrderSummary,
  type DmsOrderUser,
  parseDmsActionAck,
  parseDmsClassifyList,
  parseDmsCreateOrderResponse,
  parseDmsExecModeList,
  parseDmsOrderDetail,
  parseDmsOrderList,
  parseDmsSubmitConfirmInfo,
  parseDmsUserSearch,
  validateCreateOrderInput,
} from '../../domain/dms-order.js'
import { type DmsDatabaseEntry, DmsQueryError } from '../../domain/dms-target.js'
import type { DmsBrowserBridge } from './dms-browser-bridge.js'

/** Cache lifetime for order classify and execution-mode metadata (10 minutes). */
export const DMS_ORDER_META_CACHE_TTL_MS = 10 * 60_000

/** Construction options for {@link DmsOrderGateway}. */
export interface DmsOrderGatewayOptions {
  /** Browser bridge executing requests inside the `dms.aliyun.com` origin. */
  readonly bridge: DmsBrowserBridge
  /** Resolve an authorized DMS database entry for a connection/schema pair. */
  readonly resolveDatabase: (connectionId: string, database: string, signal: AbortSignal) => Promise<DmsDatabaseEntry>
  /** Request timeout hint in milliseconds. */
  readonly queryTimeoutMs: number
}

/** Discriminated eval outcome returned by in-page order scripts. */
type OrderMetaEvalResult =
  | { readonly authRequired: true }
  | { readonly ok: true; readonly classifyRaw: string; readonly execModeRaw: string }
  | { readonly ok: false; readonly error: string }

type OrderRawEvalResult =
  | { readonly authRequired: true }
  | { readonly ok: true; readonly rawJson: string }
  | { readonly ok: false; readonly error: string }

type OrderDetailEvalResult =
  | { readonly authRequired: true }
  | {
      readonly ok: true
      readonly detailRaw: string
      readonly checkListRaw: string | null
      readonly workflowRaw?: string | null
      readonly auditRaw?: string | null
      readonly logsRaw?: string | null
    }
  | { readonly ok: false; readonly error: string }

type OrderModifySqlEvalResult =
  | { readonly authRequired: true }
  | { readonly ok: true; readonly modifyRaw: string; readonly retryRaw: string }
  | { readonly ok: false; readonly error: string }

/** Map pure {@link DmsQueryError} parser failures into {@link GatewayError}. */
function mapDmsQueryError(error: unknown): never {
  if (error instanceof DmsQueryError) {
    throw new GatewayError(error.code, error.message)
  }
  throw error
}

/** Validate a positive integer order id before sending a request. */
function assertOrderId(orderId: number): void {
  if (!Number.isInteger(orderId) || orderId <= 0) {
    throw new GatewayError('gateway-error', 'Invalid DMS order id')
  }
}

/** Shared in-page helpers for `_csrf` cookies and auth/token expiry checks. */
const ORDER_COMMON_SNIPPET = `
const AUTH_ERROR_CODES = new Set([
  'ConsoleNeedLogin',
  'NeedLogin',
  'NotLogin',
  'UserNotLogin',
  'InvalidSecToken',
  'TokenInvalid',
  'CsrfTokenInvalid',
  'SessionTimeout',
]);
const isAuthExpiredBody = (text) => {
  const trimmed = typeof text === 'string' ? text.trimStart() : '';
  if (trimmed.startsWith('<')) return true;
  let parsed;
  try { parsed = JSON.parse(trimmed); } catch { return false; }
  if (!parsed || typeof parsed !== 'object') return false;
  const candidates = [
    parsed.code,
    parsed.Code,
    parsed.errorCode,
    parsed.ErrorCode,
    parsed.data && parsed.data.code,
    parsed.data && parsed.data.Code,
  ];
  for (const c of candidates) {
    if (typeof c === 'string' && AUTH_ERROR_CODES.has(c.trim())) return true;
  }
  return false;
};
const readCsrfToken = () => {
  const cookie = typeof document !== 'undefined' && typeof document.cookie === 'string' ? document.cookie : '';
  for (const part of cookie.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    if (key === '_csrf') {
      const val = decodeURIComponent(part.slice(idx + 1).trim());
      if (val && val !== 'null') return val;
    }
  }
  return '';
};
const appendCsrfQuery = (url, csrf) => {
  if (!csrf) return url;
  const sep = url.includes('?') ? '&' : '?';
  return url + sep + '_csrf=' + encodeURIComponent(csrf);
};
const postForm = async (url, fields, label) => {
  const csrf = readCsrfToken();
  const body = new URLSearchParams();
  for (const [k, v] of Object.entries(fields)) {
    body.set(k, String(v));
  }
  if (csrf) body.set('_csrf', csrf);
  const res = await fetch(url, {
    method: 'POST',
    credentials: 'include',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
      'X-Requested-With': 'FETCH',
    },
    body: body.toString(),
  });
  if (res.status === 401 || res.status === 403 || res.redirected) {
    return { authRequired: true, text: '' };
  }
  const text = await res.text();
  if (isAuthExpiredBody(text)) {
    return { authRequired: true, text: '' };
  }
  if (!res.ok) {
    return { authRequired: false, httpError: label + ' HTTP ' + res.status, text };
  }
  return { authRequired: false, httpError: null, text };
};
const postJson = async (url, payload, label) => {
  const csrf = readCsrfToken();
  const body = csrf ? { ...payload, _csrf: csrf } : payload;
  const res = await fetch(appendCsrfQuery(url, csrf), {
    method: 'POST',
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'X-Requested-With': 'FETCH',
    },
    body: JSON.stringify(body),
  });
  if (res.status === 401 || res.status === 403 || res.redirected) {
    return { authRequired: true, text: '' };
  }
  const text = await res.text();
  if (isAuthExpiredBody(text)) {
    return { authRequired: true, text: '' };
  }
  if (!res.ok) {
    return { authRequired: false, httpError: label + ' HTTP ' + res.status, text };
  }
  return { authRequired: false, httpError: null, text };
};
`

const FETCH_ORDER_META_FN = ORDER_COMMON_SNIPPET + `
const [classifyRes, execModeRes] = await Promise.all([
  postForm('/ndatacorrect/getClassifyList', {}, 'DMS getClassifyList'),
  postForm('/ndatacorrect/getExecModeList', {}, 'DMS getExecModeList'),
]);
if (classifyRes.authRequired || execModeRes.authRequired) return { authRequired: true };
if (classifyRes.httpError) return { ok: false, error: classifyRes.httpError };
if (execModeRes.httpError) return { ok: false, error: execModeRes.httpError };
return { ok: true, classifyRaw: classifyRes.text, execModeRaw: execModeRes.text };
`

const SEARCH_ORDER_USERS_FN = ORDER_COMMON_SNIPPET + `
const res = await postForm('/user/queryUsersByNameForSearch', { userName: String(arg.userName) }, 'DMS user search');
if (res.authRequired) return { authRequired: true };
if (res.httpError) return { ok: false, error: res.httpError };
return { ok: true, rawJson: res.text };
`

const CREATE_ORDER_FN = ORDER_COMMON_SNIPPET + `
const res = await postJson('/order/create', arg.payload, 'DMS order create');
if (res.authRequired) return { authRequired: true };
if (res.httpError) return { ok: false, error: res.httpError };
return { ok: true, rawJson: res.text };
`

const FETCH_ORDER_DETAIL_FN = ORDER_COMMON_SNIPPET + `
const orderId = Number(arg.orderId);
const detailRes = await postForm('/order/detail', { orderId }, 'DMS order detail');
if (detailRes.authRequired) return { authRequired: true };
if (detailRes.httpError) return { ok: false, error: detailRes.httpError };
let taskId = null;
let hasInlineChecks = false;
let workflowInstanceId = null;
try {
  const parsed = JSON.parse(detailRes.text);
  const root = parsed && typeof parsed.root === 'object' && parsed.root !== null ? parsed.root : parsed;
  const extra = root && typeof root.pluginExtraData === 'object' && root.pluginExtraData !== null ? root.pluginExtraData : null;
  const dcConfig = extra && typeof extra.dcConfigDO === 'object' && extra.dcConfigDO !== null ? extra.dcConfigDO : null;
  const candidate = dcConfig ? Number(dcConfig.currentTaskId) : NaN;
  if (Number.isInteger(candidate) && candidate > 0) taskId = candidate;
  if (extra && Array.isArray(extra.taskCheckDOList) && extra.taskCheckDOList.length > 0) hasInlineChecks = true;
  const wfCandidate = root ? Number(root.workflowInstanceId) : NaN;
  if (Number.isInteger(wfCandidate) && wfCandidate > 0) workflowInstanceId = wfCandidate;
} catch {}
const safeCall = async (promise) => {
  try { return await promise; } catch { return { authRequired: false, httpError: 'fetch failed', text: '' }; }
};
const [checkRes, logsRes, wfRes] = await Promise.all([
  !hasInlineChecks && taskId !== null
    ? safeCall(postJson('/order/action', {
        orderId,
        actionName: 'getTaskCheckList',
        actionDetail: { taskId },
      }, 'DMS getTaskCheckList'))
    : Promise.resolve(null),
  safeCall(postForm('/order/logs', { orderId }, 'DMS order logs')),
  workflowInstanceId !== null
    ? safeCall(postForm('/workflowx/loadWorkflowRuntimeInstance', { runtimeInsId: workflowInstanceId }, 'DMS workflow detail'))
    : Promise.resolve(null),
]);
if ((checkRes && checkRes.authRequired) || (logsRes && logsRes.authRequired) || (wfRes && wfRes.authRequired)) {
  return { authRequired: true };
}
const checkListRaw = checkRes && !checkRes.httpError ? checkRes.text : null;
const logsRaw = logsRes && !logsRes.httpError ? logsRes.text : null;
const workflowRaw = wfRes && !wfRes.httpError ? wfRes.text : null;
let auditRaw = null;
if (workflowRaw) {
  let auditId = null;
  try {
    const parsedWf = JSON.parse(workflowRaw);
    const wfRoot = parsedWf && typeof parsedWf.root === 'object' && parsedWf.root !== null ? parsedWf.root : null;
    const rawKey = wfRoot && wfRoot.realWorkKey !== undefined && wfRoot.realWorkKey !== null ? Number(wfRoot.realWorkKey) : NaN;
    if (Number.isInteger(rawKey) && rawKey > 0) auditId = rawKey;
  } catch {}
  if (auditId !== null) {
    const auditRes = await safeCall(postForm('/workflow/query-detail', { auditId }, 'DMS workflow audit detail'));
    if (auditRes && auditRes.authRequired) return { authRequired: true };
    if (auditRes && !auditRes.httpError) auditRaw = auditRes.text;
  }
}
return { ok: true, detailRaw: detailRes.text, checkListRaw, workflowRaw, auditRaw, logsRaw };
`

const MODIFY_AFFECT_ROWS_FN = ORDER_COMMON_SNIPPET + `
const res = await postJson('/order/action', {
  orderId: Number(arg.orderId),
  actionName: 'modifyAffectRows',
  actionDetail: { estimateAffectRows: Number(arg.estimateAffectRows) },
}, 'DMS modifyAffectRows');
if (res.authRequired) return { authRequired: true };
if (res.httpError) return { ok: false, error: res.httpError };
return { ok: true, rawJson: res.text };
`

const MODIFY_EXEC_SQL_AND_RETRY_FN = ORDER_COMMON_SNIPPET + `
const modifyRes = await postJson('/order/action', {
  orderId: Number(arg.orderId),
  actionName: 'modifyExecSQL',
  actionDetail: { execSQL: String(arg.sql) },
}, 'DMS modifyExecSQL');
if (modifyRes.authRequired) return { authRequired: true };
if (modifyRes.httpError) return { ok: false, error: modifyRes.httpError };
let modifyOk = false;
try {
  const parsed = JSON.parse(modifyRes.text);
  modifyOk = Boolean(parsed && parsed.success === true);
} catch {}
if (!modifyOk) {
  return { ok: true, modifyRaw: modifyRes.text, retryRaw: modifyRes.text };
}
const retryRes = await postJson('/order/action', {
  orderId: Number(arg.orderId),
  actionName: 'retryPreCheck',
  actionDetail: {},
}, 'DMS retryPreCheck');
if (retryRes.authRequired) return { authRequired: true };
if (retryRes.httpError) return { ok: false, error: retryRes.httpError };
return { ok: true, modifyRaw: modifyRes.text, retryRaw: retryRes.text };
`

const GET_SUBMIT_CONFIRM_INFO_FN = ORDER_COMMON_SNIPPET + `
const res = await postJson('/order/action', {
  orderId: Number(arg.orderId),
  actionName: 'getSubmitConfirmInfo',
  actionDetail: {},
}, 'DMS getSubmitConfirmInfo');
if (res.authRequired) return { authRequired: true };
if (res.httpError) return { ok: false, error: res.httpError };
return { ok: true, rawJson: res.text };
`

const SUBMIT_ORDER_APPROVAL_FN = ORDER_COMMON_SNIPPET + `
const orderId = Number(arg.orderId);
const res = await postJson('/order/wf/create?orderId=' + encodeURIComponent(String(orderId)), { orderId }, 'DMS order submit');
if (res.authRequired) return { authRequired: true };
if (res.httpError) return { ok: false, error: res.httpError };
return { ok: true, rawJson: res.text };
`

const CLOSE_ORDER_FN = ORDER_COMMON_SNIPPET + `
const res = await postForm('/order/close', {
  orderId: Number(arg.orderId),
  message: String(arg.message),
}, 'DMS order close');
if (res.authRequired) return { authRequired: true };
if (res.httpError) return { ok: false, error: res.httpError };
return { ok: true, rawJson: res.text };
`

const LIST_MY_ORDERS_FN = ORDER_COMMON_SNIPPET + `
const limit = Math.max(1, Math.min(50, Number(arg.pageSize) || 15));
const pageNumber = Math.max(1, Number(arg.pageNumber) || 1);
const payload = {
  resultType: 'AS_COMMITTER',
  status: String(arg.orderStatus || 'ALL'),
  pluginType: typeof arg.pluginType === 'string' ? arg.pluginType : '',
  page: { offset: (pageNumber - 1) * limit, limit },
  searchSource: 'MY_ORDER',
};
if (typeof arg.searchContent === 'string' && arg.searchContent.trim().length > 0) {
  payload.searchContent = arg.searchContent.trim();
}
const res = await postJson('/order/list/commonSearch?searchSource=MY_ORDER', payload, 'DMS order list');
if (res.authRequired) return { authRequired: true };
if (res.httpError) return { ok: false, error: res.httpError };
return { ok: true, rawJson: res.text };
`

/** Aliyun DMS Data Change Order gateway (`DC_COMMON` + `TEXT`). */
export class DmsOrderGateway {
  private metaCache: { readonly metadata: DmsOrderMetadata; readonly fetchedAt: number } | null = null

  /**
   * @param options - browser bridge, authorized DB resolver, and timeout.
   */
  constructor(private readonly options: DmsOrderGatewayOptions) {}

  /** Run a read-only `order-page` script with one silent `forceReload` retry on auth expiry. */
  private async evaluateReadWithAuthRecovery<T extends { readonly authRequired: true } | { readonly ok: boolean }>(
    fnBody: string,
    arg: unknown,
    signal: AbortSignal,
  ): Promise<Exclude<T, { readonly authRequired: true }>> {
    const first = await this.options.bridge.evaluateOnDms<T>(fnBody, arg, signal, { target: 'order-page' })
    if (!('authRequired' in first)) {
      return first as Exclude<T, { readonly authRequired: true }>
    }
    const retry = await this.options.bridge.evaluateOnDms<T>(
      fnBody,
      arg,
      signal,
      { target: 'order-page', forceReload: true },
    )
    if ('authRequired' in retry) {
      throw new GatewayError('auth-required', 'DMS login required')
    }
    return retry as Exclude<T, { readonly authRequired: true }>
  }

  /** Run a mutating `order-page` script strictly once (never auto-retries). */
  private async evaluateMutating<T extends { readonly authRequired: true } | { readonly ok: boolean }>(
    fnBody: string,
    arg: unknown,
    signal: AbortSignal,
  ): Promise<Exclude<T, { readonly authRequired: true }>> {
    const result = await this.options.bridge.evaluateOnDms<T>(fnBody, arg, signal, { target: 'order-page' })
    if ('authRequired' in result) {
      throw new GatewayError('auth-required', 'DMS login required')
    }
    return result as Exclude<T, { readonly authRequired: true }>
  }

  /**
   * Fetch classify and execution-mode dropdown options (cached for 10 minutes).
   * @param signal - caller cancellation.
   * @returns metadata options for the change-order form.
   */
  async getMetadata(signal: AbortSignal): Promise<DmsOrderMetadata> {
    const now = Date.now()
    if (this.metaCache !== null && now - this.metaCache.fetchedAt < DMS_ORDER_META_CACHE_TTL_MS) {
      return this.metaCache.metadata
    }
    const result = await this.evaluateReadWithAuthRecovery<OrderMetaEvalResult>(
      FETCH_ORDER_META_FN,
      {},
      signal,
    )
    if (!result.ok) {
      throw new GatewayError('gateway-error', result.error)
    }
    let metadata: DmsOrderMetadata
    try {
      metadata = {
        classifyList: parseDmsClassifyList(result.classifyRaw),
        execModeList: parseDmsExecModeList(result.execModeRaw),
      }
    } catch (err) {
      mapDmsQueryError(err)
    }
    this.metaCache = { metadata, fetchedAt: Date.now() }
    return metadata
  }

  /**
   * Search DMS users for related-user notifications.
   * @param query - name substring to search.
   * @param signal - caller cancellation.
   * @returns matching DMS users (empty when `query` is blank).
   */
  async searchUsers(query: string, signal: AbortSignal): Promise<DmsOrderUser[]> {
    const trimmed = query.trim()
    if (trimmed.length === 0) return []
    const result = await this.evaluateReadWithAuthRecovery<OrderRawEvalResult>(
      SEARCH_ORDER_USERS_FN,
      { userName: trimmed },
      signal,
    )
    if (!result.ok) {
      throw new GatewayError('gateway-error', result.error)
    }
    try {
      return parseDmsUserSearch(result.rawJson)
    } catch (err) {
      mapDmsQueryError(err)
    }
  }

  /**
   * Create a `DC_COMMON` + `TEXT` data-change draft order (never auto-retried).
   * @param input - validated form fields.
   * @param signal - caller cancellation.
   * @returns newly created order id and canonical DMS detail URL.
   */
  async createOrder(
    input: DmsCreateOrderInput,
    signal: AbortSignal,
  ): Promise<{ readonly orderId: number; readonly detailUrl: string }> {
    const validationError = validateCreateOrderInput(input)
    if (validationError !== null) {
      throw new GatewayError('gateway-error', validationError)
    }
    const entry = await this.options.resolveDatabase(input.connectionId, input.database, signal)
    const payload = {
      pluginType: 'DC_COMMON',
      comment: input.comment,
      relatedUserList: input.relatedUserIds ?? [],
      pluginParam: {
        classify: input.classify,
        execMode: input.execMode,
        dbItemList: [{ dbId: Number(entry.dbId), logic: false, dbType: entry.dbType }],
        estimateAffectRows: input.estimateAffectRows,
        sqlType: 'TEXT',
        execSql: input.sql,
        rbSQLType: 'TEXT',
        rbSQL: input.rollbackSql ?? '',
      },
    }
    const result = await this.evaluateMutating<OrderRawEvalResult>(
      CREATE_ORDER_FN,
      { payload },
      signal,
    )
    if (!result.ok) {
      throw new GatewayError('gateway-error', result.error)
    }
    try {
      const { orderId } = parseDmsCreateOrderResponse(result.rawJson)
      return { orderId, detailUrl: dmsOrderDetailUrl(orderId) }
    } catch (err) {
      mapDmsQueryError(err)
    }
  }

  /**
   * Read an order's current status and precheck items.
   * @param orderId - DMS order id.
   * @param signal - caller cancellation.
   * @returns normalized order summary including precheck status flags.
   */
  async getOrderDetail(orderId: number, signal: AbortSignal): Promise<DmsOrderSummary> {
    assertOrderId(orderId)
    const result = await this.evaluateReadWithAuthRecovery<OrderDetailEvalResult>(
      FETCH_ORDER_DETAIL_FN,
      { orderId },
      signal,
    )
    if (!result.ok) {
      throw new GatewayError('gateway-error', result.error)
    }
    try {
      return parseDmsOrderDetail(result.detailRaw, result.checkListRaw, {
        workflowRaw: result.workflowRaw ?? null,
        auditRaw: result.auditRaw ?? null,
        logsRaw: result.logsRaw ?? null,
      })
    } catch (err) {
      mapDmsQueryError(err)
    }
  }

  /**
   * Update the estimated affected rows on a draft order (never auto-retried).
   * @param orderId - DMS order id.
   * @param estimateAffectRows - positive integer row estimate.
   * @param signal - caller cancellation.
   */
  async modifyAffectRows(orderId: number, estimateAffectRows: number, signal: AbortSignal): Promise<void> {
    assertOrderId(orderId)
    if (!Number.isInteger(estimateAffectRows) || estimateAffectRows <= 0) {
      throw new GatewayError('gateway-error', 'estimateAffectRows must be a positive integer')
    }
    const result = await this.evaluateMutating<OrderRawEvalResult>(
      MODIFY_AFFECT_ROWS_FN,
      { orderId, estimateAffectRows },
      signal,
    )
    if (!result.ok) {
      throw new GatewayError('gateway-error', result.error)
    }
    try {
      parseDmsActionAck(result.rawJson)
    } catch (err) {
      mapDmsQueryError(err)
    }
  }

  /**
   * Replace a draft order's SQL and trigger precheck again (never auto-retried).
   * @param orderId - DMS order id.
   * @param sql - updated SQL script.
   * @param signal - caller cancellation.
   */
  async modifyExecSqlAndRetry(orderId: number, sql: string, signal: AbortSignal): Promise<void> {
    assertOrderId(orderId)
    if (sql.trim().length === 0) {
      throw new GatewayError('gateway-error', 'SQL must not be empty')
    }
    const result = await this.evaluateMutating<OrderModifySqlEvalResult>(
      MODIFY_EXEC_SQL_AND_RETRY_FN,
      { orderId, sql },
      signal,
    )
    if (!result.ok) {
      throw new GatewayError('gateway-error', result.error)
    }
    try {
      parseDmsActionAck(result.modifyRaw)
      parseDmsActionAck(result.retryRaw)
    } catch (err) {
      mapDmsQueryError(err)
    }
  }

  /**
   * Read the approval confirmation summary for a prechecked draft order.
   * @param orderId - DMS order id.
   * @param signal - caller cancellation.
   * @returns confirmation counts shown before submitting for approval.
   */
  async getSubmitConfirmInfo(orderId: number, signal: AbortSignal): Promise<DmsOrderSubmitConfirmInfo> {
    assertOrderId(orderId)
    const result = await this.evaluateReadWithAuthRecovery<OrderRawEvalResult>(
      GET_SUBMIT_CONFIRM_INFO_FN,
      { orderId },
      signal,
    )
    if (!result.ok) {
      throw new GatewayError('gateway-error', result.error)
    }
    try {
      return parseDmsSubmitConfirmInfo(result.rawJson)
    } catch (err) {
      mapDmsQueryError(err)
    }
  }

  /**
   * Submit a prechecked draft order into the DMS approval workflow (never auto-retried).
   * @param orderId - DMS order id.
   * @param signal - caller cancellation.
   */
  async submitOrderApproval(orderId: number, signal: AbortSignal): Promise<void> {
    assertOrderId(orderId)
    const result = await this.evaluateMutating<OrderRawEvalResult>(
      SUBMIT_ORDER_APPROVAL_FN,
      { orderId },
      signal,
    )
    if (!result.ok) {
      throw new GatewayError('gateway-error', result.error)
    }
    try {
      parseDmsActionAck(result.rawJson)
    } catch (err) {
      mapDmsQueryError(err)
    }
  }

  /**
   * Close a draft DMS order with a reason message (never auto-retried).
   * @param orderId - DMS order id.
   * @param message - closure reason.
   * @param signal - caller cancellation.
   */
  async closeOrder(orderId: number, message: string, signal: AbortSignal): Promise<void> {
    assertOrderId(orderId)
    const result = await this.evaluateMutating<OrderRawEvalResult>(
      CLOSE_ORDER_FN,
      { orderId, message: message.trim() },
      signal,
    )
    if (!result.ok) {
      throw new GatewayError('gateway-error', result.error)
    }
    try {
      parseDmsActionAck(result.rawJson)
    } catch (err) {
      mapDmsQueryError(err)
    }
  }

  /**
   * List orders submitted by the current DMS user (`AS_COMMITTER`).
   * @param options - pagination and status filter.
   * @param signal - caller cancellation.
   * @returns normalized order list page.
   */
  async listMyOrders(
    options: {
      readonly pageNumber?: number | undefined
      readonly pageSize?: number | undefined
      readonly orderStatus?: DmsOrderStatusFilter | undefined
      readonly pluginType?: string | undefined
      readonly searchContent?: string | undefined
    },
    signal: AbortSignal,
  ): Promise<DmsOrderListPage> {
    const pageNumber = options.pageNumber !== undefined && Number.isInteger(options.pageNumber) && options.pageNumber >= 1
      ? options.pageNumber
      : 1
    const rawSize = options.pageSize !== undefined && Number.isInteger(options.pageSize) ? options.pageSize : 15
    const pageSize = Math.max(1, Math.min(50, rawSize))
    const orderStatus: DmsOrderStatusFilter = options.orderStatus ?? 'ALL'
    const pluginType = typeof options.pluginType === 'string' ? options.pluginType.trim() : ''
    const searchContent = typeof options.searchContent === 'string' ? options.searchContent.trim() : ''
    const result = await this.evaluateReadWithAuthRecovery<OrderRawEvalResult>(
      LIST_MY_ORDERS_FN,
      { pageNumber, pageSize, orderStatus, pluginType, searchContent },
      signal,
    )
    if (!result.ok) {
      throw new GatewayError('gateway-error', result.error)
    }
    try {
      return parseDmsOrderList(result.rawJson, pageNumber, pageSize)
    } catch (err) {
      mapDmsQueryError(err)
    }
  }
}
