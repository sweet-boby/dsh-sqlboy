/**
 * Pure domain helpers for Aliyun DMS Data Change Orders (`DC_COMMON` + `TEXT`,
 * including multi-statement scripts).
 *
 * Transport-free and browser-safe: neither Node builtins, browser bridges, nor
 * HTTP appear here.
 *
 * @module dsh-sqlboy/domain/dms-order
 */

import { DmsQueryError } from './dms-target.js'
import { statementRanges } from './statement-ranges.js'
import { classifySql, isReadOnlyKind, stripComments } from './statement.js'

/** Maximum UTF-8 byte length accepted for inline `TEXT` Data Change Order SQL. */
export const DMS_ORDER_MAX_TEXT_SQL_BYTES = 200_000

/** Base page URL for DMS Data Change Order details. */
const DMS_ORDER_DETAIL_BASE_URL = 'https://dms.aliyun.com/order/page/DATA_CORRECT/detail/'

/** Base page URL for DMS permission order details. */
const DMS_APPLY_AUTH_DETAIL_BASE_URL = 'https://dms.aliyun.com/order/page/APPLY_AUTH/detail/'

/** Base page URL for DMS data export order details. */
const DMS_DATA_EXPORT_DETAIL_BASE_URL = 'https://dms.aliyun.com/order/page/DATA_EXPORT/detail/'

/** Human-readable fallback labels for standard DMS precheck `checkStep` codes. */
const CHECK_STEP_LABELS: Readonly<Record<string, string>> = {
  SQL_PARSE: 'SQL 拆分',
  SQL_TYPE_CHECK: '类型检查',
  PERMISSION_CHECK: '权限检查',
  PERM_CHECK: '权限检查',
  SQL_REVIEW: 'SQL 审核',
  AFFECT_ROWS_CHECK: '影响行数检查',
  ROW_CHECK: '影响行数检查',
  SCAN_ROW_CHECK: '扫描行数检查',
  BACKUP_CHECK: '备份检查',
}

/** Leading `-- comment:` / `# comment:` directive line. */
const COMMENT_DIRECTIVE_LINE = /^(?:--|#)\s*comment\s*[:=]\s*(.+?)\s*$/iu

/** Leading `INSERT ...` clause allowing common MySQL modifiers. */
const INSERT_HEAD = /^INSERT\s+(?:(?:LOW_PRIORITY|DELAYED|HIGH_PRIORITY|IGNORE)\s+)*(?:INTO\s+)?/iu

/** `VALUES` / `VALUE` keyword starting inline row tuples. */
const VALUES_KEYWORD = /^(?:VALUES|VALUE)\b/iu

/** Shared UTF-8 encoder compatible with both Node and browsers. */
const UTF8_ENCODER = new TextEncoder()

/** One classify option returned by DMS `getClassifyList`. */
export interface DmsOrderClassifyOption {
  readonly key: string
  readonly value: string
}

/** One execution-mode option returned by DMS `getExecModeList`. */
export interface DmsOrderExecModeOption {
  readonly key: string
  readonly value: string
}

/** One user entry returned by DMS `queryUsersByNameForSearch`. */
export interface DmsOrderUser {
  readonly id: number
  readonly nickName: string
  readonly loginName?: string | null | undefined
  readonly uid?: string | null | undefined
}

/** Cached dropdown metadata required when creating a Data Change Order. */
export interface DmsOrderMetadata {
  readonly classifyList: readonly DmsOrderClassifyOption[]
  readonly execModeList: readonly DmsOrderExecModeOption[]
}

/** Normalized status of one precheck item in `taskCheckDOList`. */
export type DmsOrderCheckStatus = 'PASS' | 'FAIL' | 'WARN' | 'RUNNING' | 'UNKNOWN'

/** One precheck step rendered for a Data Change Order. */
export interface DmsOrderCheckItem {
  readonly step: string
  readonly label: string
  readonly status: DmsOrderCheckStatus
  readonly message: string
}

/** Summary returned by DMS `getSubmitConfirmInfo` before approval submission. */
export interface DmsOrderSubmitConfirmInfo {
  readonly dbNum: number
  readonly sqlNum: number
  readonly sqlNumOfSuccess: number
  readonly totalAffectRows: number | null
  readonly estimateAffectRows: number | null
  readonly ignoreAffectRows: boolean
}

/** Normalized status of one approval workflow node returned by `/workflow/query-detail`. */
export type DmsOrderAuditNodeStatus = 'PASS' | 'FAIL' | 'PENDING' | 'UNKNOWN'

/** One approval step in the DMS workflow timeline. */
export interface DmsOrderAuditNode {
  readonly nodeId: number | null
  readonly name: string
  readonly status: DmsOrderAuditNodeStatus
  readonly operatorName: string | null
  readonly operTime: string | null
  readonly comment: string
  readonly candidates: readonly string[]
}

/** One chronological entry returned by DMS `/order/logs`. */
export interface DmsOrderLogEntry {
  readonly time: string | null
  readonly user: string | null
  readonly level: 'INFO' | 'WARN' | 'ERROR'
  readonly content: string
}

/** Optional supplemental raw JSON bodies fetched alongside `POST /order/detail`. */
export interface DmsOrderDetailSupplements {
  readonly workflowRaw?: string | null | undefined
  readonly auditRaw?: string | null | undefined
  readonly logsRaw?: string | null | undefined
}

/** Normalized view of one DMS Data Change Order. */
export interface DmsOrderSummary {
  readonly orderId: number
  readonly statusCode: string
  readonly statusDesc: string
  readonly realStatus: string | null
  readonly workflowStatusDesc: string | null
  readonly comment: string
  readonly committer: string | null
  readonly gmtCreate: string | null
  readonly gmtModified: string | null
  readonly taskId: number | null
  readonly actualAffectRows: number | null
  readonly estimateAffectRows: number | null
  readonly execMode: string | null
  readonly classifyDesc: string | null
  readonly execModeDesc: string | null
  readonly riskLevel: string | null
  readonly targetDbName: string | null
  readonly targetEnvType: string | null
  readonly targetDbType: string | null
  readonly execSql: string | null
  readonly rollbackSql: string | null
  readonly relatedUsers: readonly string[]
  readonly workflowInstanceId: number | null
  readonly workflowStatusCode: string | null
  readonly workflowMessage: string | null
  readonly riskReasons: readonly string[]
  readonly currentHandlers: readonly string[]
  readonly rejectReason: string | null
  readonly auditNodes: readonly DmsOrderAuditNode[]
  readonly logs: readonly DmsOrderLogEntry[]
  readonly detailUrl: string
  readonly checks: readonly DmsOrderCheckItem[]
  readonly precheckFinished: boolean
  readonly precheckPassed: boolean
  readonly canSubmitApproval: boolean
}

/** Input validated before calling DMS `POST /order/create`. */
export interface DmsCreateOrderInput {
  readonly connectionId: string
  readonly database: string
  readonly sql: string
  readonly rollbackSql?: string | null | undefined
  readonly comment: string
  readonly classify: string
  readonly execMode: string
  readonly estimateAffectRows: number
  readonly relatedUserIds?: readonly number[] | undefined
}

/** Status filter accepted by DMS `/order/list/commonSearch`. */
export type DmsOrderStatusFilter = 'ALL' | 'RUNNING' | 'FINISHED'

/** One order row returned by DMS `/order/list/commonSearch`. */
export interface DmsOrderListItem {
  readonly orderId: number
  readonly pluginType: string
  readonly comment: string
  readonly committer: string | null
  readonly gmtCreate: string | null
  readonly gmtModified: string | null
  readonly statusCode: string
  readonly statusDesc: string
  readonly handlerNames: readonly string[]
  readonly detailUrl: string
}

/** Paginated list of orders submitted by the signed-in DMS user. */
export interface DmsOrderListPage {
  readonly items: readonly DmsOrderListItem[]
  readonly totalCount: number
  readonly pageNumber: number
  readonly pageSize: number
}

/** Build the DMS web console detail URL for one Data Change Order. */
export function dmsOrderDetailUrl(orderId: number): string {
  return DMS_ORDER_DETAIL_BASE_URL + String(orderId)
}

/**
 * Build the DMS web console detail URL matched to an order's plugin type.
 * @param orderId - DMS order id.
 * @param pluginType - DMS order plugin type (for example `DC_COMMON`, `PERM_APPLY`, `DATA_EXPORT`).
 * @returns console detail URL.
 */
export function dmsOrderUrlForPlugin(orderId: number, pluginType: string): string {
  const upper = pluginType.trim().toUpperCase()
  if (upper === 'PERM_APPLY' || upper === 'OWNER_APPLY') {
    return DMS_APPLY_AUTH_DETAIL_BASE_URL + String(orderId)
  }
  if (upper === 'DATA_EXPORT') {
    return DMS_DATA_EXPORT_DETAIL_BASE_URL + String(orderId)
  }
  return dmsOrderDetailUrl(orderId)
}

/** Narrow a value to a non-null, non-array object record. */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Parse a raw JSON string into a top-level object record or throw {@link DmsQueryError}. */
function parseJsonRecord(rawJson: string, label: string): Record<string, unknown> {
  let parsed: unknown
  try {
    parsed = JSON.parse(rawJson)
  } catch {
    throw new DmsQueryError('gateway-error', 'Invalid ' + label + ' JSON')
  }
  if (!isRecord(parsed)) {
    throw new DmsQueryError('gateway-error', 'Invalid ' + label + ' payload')
  }
  return parsed
}

/** Read a trimmed non-empty string from a string or finite number, or null. */
function toNonEmptyString(value: unknown): string | null {
  if (typeof value === 'string') {
    const trimmed = value.trim()
    return trimmed.length > 0 ? trimmed : null
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return String(value)
  }
  return null
}

/** Read the first non-empty string across the given object keys. */
function pickFirstString(record: Record<string, unknown> | null, keys: readonly string[]): string | null {
  if (record === null) return null
  for (const key of keys) {
    const value = toNonEmptyString(record[key])
    if (value !== null) return value
  }
  return null
}

/** Parse a positive integer from a number or numeric string, or null. */
function toPositiveInt(value: unknown): number | null {
  if (typeof value === 'number') {
    return Number.isSafeInteger(value) && value > 0 ? value : null
  }
  if (typeof value === 'string' && /^\d+$/u.test(value.trim())) {
    const num = Number(value.trim())
    return Number.isSafeInteger(num) && num > 0 ? num : null
  }
  return null
}

/** Parse a non-negative integer from a number or numeric string, or null. */
function toNonNegativeInt(value: unknown): number | null {
  if (typeof value === 'number') {
    return Number.isSafeInteger(value) && value >= 0 ? value : null
  }
  if (typeof value === 'string' && /^\d+$/u.test(value.trim())) {
    const num = Number(value.trim())
    return Number.isSafeInteger(num) && num >= 0 ? num : null
  }
  return null
}

/** Extract the best verbatim error message from a DMS order JSON envelope. */
function pickEnvelopeError(root: Record<string, unknown>, fallback: string): string {
  return pickFirstString(root, ['errorMessage', 'message', 'Message', 'ErrorMessage', 'errorCode', 'code'])
    ?? fallback
}

/**
 * Determine whether SQL text contains at least one non-read-only statement
 * eligible for a DMS Data Change Order (including multi-statement `;` scripts).
 * @param sql - raw SQL block text.
 * @returns true when non-empty and at least one statement is not read-only.
 */
export function isDmsChangeSql(sql: string): boolean {
  if (stripComments(sql).trim().length === 0) return false
  const ranges = statementRanges(sql)
  if (ranges === null) {
    const info = classifySql(sql)
    return info.statements > 0 && !isReadOnlyKind(info.kind)
  }
  return ranges.some(range => !isReadOnlyKind(classifySql(sql.slice(range.start, range.to)).kind))
}

/**
 * Extract an optional leading `-- comment:` or `# comment:` hint from SQL.
 * Stops at the first non-blank, non-comment line.
 * @param sql - raw SQL block text.
 * @returns trimmed comment hint, or empty string when absent.
 */
export function extractOrderCommentHint(sql: string): string {
  const lines = sql.replace(/\r\n/g, '\n').split('\n')
  for (const line of lines) {
    const trimmed = line.trim()
    if (trimmed.length === 0) continue
    if (!trimmed.startsWith('--') && !trimmed.startsWith('#')) break
    const match = COMMENT_DIRECTIVE_LINE.exec(trimmed)
    if (match !== null) {
      return (match[1] ?? '').trim()
    }
  }
  return ''
}

/** Advance past ASCII/Unicode whitespace starting at `index`. */
function skipWhitespace(text: string, start: number): number {
  let i = start
  while (i < text.length && /\s/u.test(text[i] ?? '')) i += 1
  return i
}

/** Advance past a quoted string or backtick identifier starting at `start`; returns -1 if unclosed. */
function skipQuoted(text: string, start: number): number {
  const quote = text[start]
  if (quote !== "'" && quote !== '"' && quote !== '`') return -1
  let i = start + 1
  while (i < text.length) {
    const ch = text[i]
    if (ch === '\\') {
      i += 2
      continue
    }
    if (ch === quote) {
      if (text[i + 1] === quote) {
        i += 2
        continue
      }
      return i + 1
    }
    i += 1
  }
  return -1
}

/** Advance past a balanced parenthesized group starting at `(`; returns -1 if unclosed. */
function skipParens(text: string, start: number): number {
  if (text[start] !== '(') return -1
  let depth = 0
  let i = start
  while (i < text.length) {
    const ch = text[i]
    if (ch === "'" || ch === '"' || ch === '`') {
      const next = skipQuoted(text, i)
      if (next < 0) return -1
      i = next
      continue
    }
    if (ch === '(') {
      depth += 1
    } else if (ch === ')') {
      depth -= 1
      if (depth === 0) return i + 1
    }
    i += 1
  }
  return -1
}

/** Skip a possibly schema-qualified table identifier (for example `` `db`.`users` ``). */
function skipTableName(text: string, start: number): number {
  let i = skipWhitespace(text, start)
  while (i < text.length) {
    const ch = text[i]
    if (ch === '`' || ch === '"') {
      const next = skipQuoted(text, i)
      if (next < 0) return -1
      i = next
    } else {
      const match = /^[A-Za-z0-9_$]+/u.exec(text.slice(i))
      if (match === null) return -1
      i += match[0].length
    }
    i = skipWhitespace(text, i)
    if (text[i] === '.') {
      i = skipWhitespace(text, i + 1)
      continue
    }
    return i
  }
  return -1
}

/** Count row tuples in a single simple `INSERT ... VALUES (...), (...)` statement. */
function countSingleInsertRows(statement: string): number | null {
  const cleaned = stripComments(statement).trim().replace(/;\s*$/u, '').trim()
  const head = INSERT_HEAD.exec(cleaned)
  if (head === null) return null

  let i = skipTableName(cleaned, head[0].length)
  if (i < 0) return null
  i = skipWhitespace(cleaned, i)

  if (cleaned[i] === '(') {
    const afterCols = skipParens(cleaned, i)
    if (afterCols < 0) return null
    i = skipWhitespace(cleaned, afterCols)
  }

  const valuesMatch = VALUES_KEYWORD.exec(cleaned.slice(i))
  if (valuesMatch === null) return null
  i = skipWhitespace(cleaned, i + valuesMatch[0].length)

  let count = 0
  while (i < cleaned.length) {
    if (cleaned[i] !== '(') return null
    const afterTuple = skipParens(cleaned, i)
    if (afterTuple < 0) return null
    count += 1
    i = skipWhitespace(cleaned, afterTuple)
    if (i >= cleaned.length) return count
    if (cleaned[i] === ',') {
      i = skipWhitespace(cleaned, i + 1)
      continue
    }
    // Reject trailing clauses such as ON DUPLICATE KEY UPDATE or RETURNING.
    return null
  }
  return null
}

/**
 * Estimate affected rows for simple `INSERT ... VALUES (...), (...)` scripts
 * by counting row tuples while respecting quoted literals and escapes.
 * Returns null for non-INSERT statements, `INSERT ... SELECT`, or complex syntax.
 * @param sql - raw SQL block text.
 * @returns estimated row count, or null when not safely estimable.
 */
export function estimateInsertAffectRows(sql: string): number | null {
  if (stripComments(sql).trim().length === 0) return null
  const ranges = statementRanges(sql)
  if (ranges === null || ranges.length === 0) return null

  let total = 0
  for (const range of ranges) {
    const count = countSingleInsertRows(sql.slice(range.start, range.to))
    if (count === null) return null
    total += count
  }
  return total > 0 ? total : null
}

/**
 * Validate input fields before submitting `POST /order/create`.
 * @param input - Data Change Order creation payload.
 * @returns concise error reason, or null when valid.
 */
export function validateCreateOrderInput(input: DmsCreateOrderInput): string | null {
  if (input.connectionId.trim().length === 0) return 'connectionId is required'
  if (input.database.trim().length === 0) return 'database is required'
  if (input.sql.trim().length === 0) return 'sql is required'
  if (UTF8_ENCODER.encode(input.sql).byteLength > DMS_ORDER_MAX_TEXT_SQL_BYTES) {
    return 'sql exceeds ' + String(DMS_ORDER_MAX_TEXT_SQL_BYTES) + ' bytes'
  }
  if (input.comment.trim().length === 0) return 'comment is required'
  if (input.classify.trim().length === 0) return 'classify is required'
  if (input.execMode.trim().length === 0) return 'execMode is required'
  if (!Number.isInteger(input.estimateAffectRows) || input.estimateAffectRows < 1) {
    return 'estimateAffectRows must be a positive integer'
  }
  return null
}

/** Parse a DMS `{ root: [...] }` dropdown list into deduplicated `{ key, value }` options. */
function parseKeyValueOptions(
  rawJson: string,
  label: string,
): { readonly key: string; readonly value: string }[] {
  const root = parseJsonRecord(rawJson, label)
  if (root.success === false) {
    throw new DmsQueryError('gateway-error', pickEnvelopeError(root, 'Failed to load ' + label))
  }
  const rawList = Array.isArray(root.root) ? root.root : Array.isArray(root.data) ? root.data : []
  const options: { readonly key: string; readonly value: string }[] = []
  const seen = new Set<string>()

  for (const item of rawList) {
    let key: string | null = null
    let value: string | null = null
    if (typeof item === 'string') {
      key = toNonEmptyString(item)
      value = key
    } else if (isRecord(item)) {
      key = pickFirstString(item, ['key', 'code', 'id', 'value', 'name'])
      value = pickFirstString(item, ['value', 'label', 'desc', 'name', 'title', 'text', 'key', 'code'])
    }
    if (key === null || seen.has(key)) continue
    seen.add(key)
    options.push({ key, value: value ?? key })
  }
  return options
}

/**
 * Parse DMS `POST /ndatacorrect/getClassifyList`.
 * @param rawJson - raw JSON response body.
 * @returns classify dropdown options.
 */
export function parseDmsClassifyList(rawJson: string): DmsOrderClassifyOption[] {
  return parseKeyValueOptions(rawJson, 'DMS classify list')
}

/**
 * Parse DMS `POST /ndatacorrect/getExecModeList`.
 * @param rawJson - raw JSON response body.
 * @returns execution-mode dropdown options.
 */
export function parseDmsExecModeList(rawJson: string): DmsOrderExecModeOption[] {
  return parseKeyValueOptions(rawJson, 'DMS exec mode list')
}

/**
 * Parse DMS `POST /user/queryUsersByNameForSearch`.
 * @param rawJson - raw JSON response body.
 * @returns deduplicated user entries carrying positive integer IDs.
 */
export function parseDmsUserSearch(rawJson: string): DmsOrderUser[] {
  const root = parseJsonRecord(rawJson, 'DMS user search')
  if (root.success === false) {
    throw new DmsQueryError('gateway-error', pickEnvelopeError(root, 'Failed to search DMS users'))
  }
  const rawList = Array.isArray(root.root) ? root.root : Array.isArray(root.data) ? root.data : []
  const users: DmsOrderUser[] = []
  const seen = new Set<number>()

  for (const item of rawList) {
    if (!isRecord(item)) continue
    const id = toPositiveInt(item.id) ?? toPositiveInt(item.userId)
    if (id === null || seen.has(id)) continue
    seen.add(id)

    const nickName = pickFirstString(item, ['nickName', 'name', 'realName', 'loginName', 'userName'])
      ?? String(id)
    const loginName = pickFirstString(item, ['loginName', 'userName', 'email'])
    const uid = pickFirstString(item, ['uid', 'userUid', 'parentUid'])

    users.push({
      id,
      nickName,
      ...(loginName !== null ? { loginName } : {}),
      ...(uid !== null ? { uid } : {}),
    })
  }
  return users
}

/**
 * Parse DMS `POST /order/create` response.
 * Supports `root: [orderId]` and `root: orderId`.
 * @param rawJson - raw JSON response body.
 * @returns created positive integer order id.
 */
export function parseDmsCreateOrderResponse(rawJson: string): { readonly orderId: number } {
  const root = parseJsonRecord(rawJson, 'DMS create order')
  if (root.success === false) {
    throw new DmsQueryError('gateway-error', pickEnvelopeError(root, 'Failed to create DMS order'))
  }
  const orderId = Array.isArray(root.root)
    ? toPositiveInt(root.root[0])
    : toPositiveInt(root.root)
  if (orderId === null) {
    throw new DmsQueryError('gateway-error', pickEnvelopeError(root, 'DMS order creation returned no orderId'))
  }
  return { orderId }
}

/** Map a DMS check status string into {@link DmsOrderCheckStatus}. */
function normalizeCheckStatus(raw: unknown): DmsOrderCheckStatus {
  const upper = (toNonEmptyString(raw) ?? '').toUpperCase()
  switch (upper) {
    case 'PASS':
    case 'PASSED':
    case 'SUCCESS':
    case 'OK':
      return 'PASS'
    case 'FAIL':
    case 'FAILED':
    case 'ERROR':
    case 'REJECT':
    case 'BLOCK':
      return 'FAIL'
    case 'WARN':
    case 'WARNING':
      return 'WARN'
    case 'INIT':
    case 'WAITING':
    case 'RUNNING':
    case 'CHECKING':
    case 'DOING':
    case 'PENDING':
    case 'PROCESSING':
      return 'RUNNING'
    default:
      return 'UNKNOWN'
  }
}

/** Extract readable check message, unwrapping JSON `{ message }` for `SQL_REVIEW` results. */
function parseCheckMessage(step: string, rawResult: unknown): string {
  if (isRecord(rawResult)) {
    return pickFirstString(rawResult, ['message', 'detail', 'reason', 'errorMessage']) ?? ''
  }
  if (typeof rawResult !== 'string') return ''
  const trimmed = rawResult.trim()
  if (trimmed.length === 0) return ''
  if (step.toUpperCase() === 'SQL_REVIEW' && trimmed.startsWith('{')) {
    try {
      const parsed: unknown = JSON.parse(trimmed)
      if (isRecord(parsed)) {
        const msg = toNonEmptyString(parsed.message)
        if (msg !== null) return msg
      }
    } catch (err) {
      void err
    }
  }
  return trimmed
}

/** Extract the raw `taskCheckDOList` array from a `getTaskCheckList` response body. */
function extractCheckListFromJson(rawCheckListJson: string): readonly unknown[] | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(rawCheckListJson)
  } catch (err) {
    void err
    return null
  }
  if (!isRecord(parsed) || parsed.success === false) return null
  if (Array.isArray(parsed.taskCheckDOList)) return parsed.taskCheckDOList
  if (isRecord(parsed.root)) {
    if (Array.isArray(parsed.root.taskCheckDOList)) return parsed.root.taskCheckDOList
  }
  if (Array.isArray(parsed.root)) return parsed.root
  if (isRecord(parsed.data) && Array.isArray(parsed.data.taskCheckDOList)) {
    return parsed.data.taskCheckDOList
  }
  return null
}

/** Convert raw `taskCheckDOList` entries into normalized {@link DmsOrderCheckItem} rows. */
function parseCheckItems(rawList: readonly unknown[]): DmsOrderCheckItem[] {
  const checks: DmsOrderCheckItem[] = []
  for (const item of rawList) {
    if (!isRecord(item)) continue
    const step = pickFirstString(item, ['checkStep', 'checkType', 'step', 'type']) ?? ''
    const explicitLabel = pickFirstString(item, ['checkTypeDesc', 'checkName', 'stepName', 'label', 'name'])
    const label = explicitLabel ?? CHECK_STEP_LABELS[step.toUpperCase()] ?? step
    const status = normalizeCheckStatus(item.checkStatus ?? item.status)
    const rawMsg = item.checkResult ?? item.message ?? item.detail
    checks.push({
      step,
      label,
      status,
      message: parseCheckMessage(step, rawMsg),
    })
  }
  return checks
}

/** Safely decode basic HTML entities and strip markup from DMS workflow reason strings. */
function stripHtmlText(raw: string): string {
  return raw
    .replace(/<br\s*\/?>/giu, ' ')
    .replace(/<[^>]+>/gu, '')
    .replaceAll('&amp;', '&')
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"')
    .replaceAll('&#39;', "'")
    .replaceAll('&#x27;', "'")
    .replace(/\s+/gu, ' ')
    .trim()
}

/** Parse a string or nullable-text field preserving SQL indentation except blank-only values. */
function toNonBlankSql(value: unknown): string | null {
  if (typeof value !== 'string') return null
  return value.trim().length > 0 ? value : null
}

/** Normalize an array of strings or user records into trimmed display names. */
function parseNameList(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  const names: string[] = []
  for (const item of value) {
    if (typeof item === 'string') {
      const trimmed = item.trim()
      if (trimmed.length > 0) names.push(trimmed)
    } else if (isRecord(item)) {
      const name = pickFirstString(item, ['nickName', 'auditUserName', 'userName', 'name', 'displayName'])
      if (name !== null) names.push(name)
    }
  }
  return names
}

/** Parse a supplemental JSON body without throwing on malformed payloads. */
function tryParseJsonRecord(rawJson: string | null | undefined): Record<string, unknown> | null {
  if (rawJson === undefined || rawJson === null || rawJson.trim().length === 0) return null
  try {
    const parsed: unknown = JSON.parse(rawJson)
    if (!isRecord(parsed) || parsed.success === false) return null
    return parsed
  } catch (err) {
    void err
    return null
  }
}

/** Map DMS workflow `nodeStatus` strings onto {@link DmsOrderAuditNodeStatus}. */
function normalizeAuditNodeStatus(raw: unknown): DmsOrderAuditNodeStatus {
  if (typeof raw !== 'string') return 'UNKNOWN'
  const upper = raw.trim().toUpperCase()
  switch (upper) {
    case 'SUCCESS':
    case 'PASS':
    case 'PASSED':
    case 'APPROVED':
    case 'AGREE':
    case 'OK':
      return 'PASS'
    case 'FAIL':
    case 'FAILED':
    case 'REJECT':
    case 'REJECTED':
    case 'DENY':
    case 'ERROR':
      return 'FAIL'
    case 'WAIT':
    case 'WAITING':
    case 'AUDITING':
    case 'RUNNING':
    case 'PENDING':
    case 'PROCESSING':
    case 'TO_AUDIT':
    case 'DOING':
    case 'INIT':
      return 'PENDING'
    default:
      return 'UNKNOWN'
  }
}

/** Parse DMS `/workflowx/loadWorkflowRuntimeInstance` response (best-effort). */
function parseWorkflowSupplement(rawJson: string | null | undefined): {
  readonly workflowStatusCode: string | null
  readonly workflowMessage: string | null
  readonly riskReasons: readonly string[]
  readonly currentHandlers: readonly string[]
} {
  const envelope = tryParseJsonRecord(rawJson)
  const root = envelope !== null && isRecord(envelope.root) ? envelope.root : null
  if (root === null) {
    return { workflowStatusCode: null, workflowMessage: null, riskReasons: [], currentHandlers: [] }
  }
  const riskReasons = Array.isArray(root.reasons)
    ? root.reasons
      .filter((entry): entry is string => typeof entry === 'string')
      .map(stripHtmlText)
      .filter(text => text.length > 0)
    : []
  return {
    workflowStatusCode: toNonEmptyString(root.workflowInsCode),
    workflowMessage: toNonEmptyString(root.runtimeMessage),
    riskReasons,
    currentHandlers: parseNameList(root.currentHandlers),
  }
}

/** Parse DMS `/workflow/query-detail` `auditNodeVOList` entries (best-effort). */
function parseAuditNodes(rawJson: string | null | undefined): DmsOrderAuditNode[] {
  const envelope = tryParseJsonRecord(rawJson)
  const root = envelope !== null && isRecord(envelope.root) ? envelope.root : null
  const list = root !== null && Array.isArray(root.auditNodeVOList) ? root.auditNodeVOList : []
  const nodes: DmsOrderAuditNode[] = []
  for (const item of list) {
    if (!isRecord(item)) continue
    const name = pickFirstString(item, ['wfNodeName', 'nodeName', 'name']) ?? ''
    if (name.length === 0) continue
    nodes.push({
      nodeId: toPositiveInt(item.nodeId),
      name,
      status: normalizeAuditNodeStatus(item.nodeStatus ?? item.nodeStatusDesc),
      operatorName: pickFirstString(item, ['operUserName', 'operatorName']),
      operTime: pickFirstString(item, ['operTime', 'nodeGmtModified']),
      comment: toNonEmptyString(item.operComment) ?? '',
      candidates: parseNameList(item.auditUserList),
    })
  }
  return nodes
}

/** Parse DMS `/order/logs` entries (best-effort). */
function parseOrderLogs(rawJson: string | null | undefined): DmsOrderLogEntry[] {
  const envelope = tryParseJsonRecord(rawJson)
  const list = envelope !== null && Array.isArray(envelope.root) ? envelope.root : []
  const entries: DmsOrderLogEntry[] = []
  for (const item of list) {
    if (!isRecord(item)) continue
    const content = toNonEmptyString(item.logContent) ?? ''
    if (content.length === 0) continue
    const rawLevel = (toNonEmptyString(item.logLevel) ?? 'INFO').toUpperCase()
    const level: 'INFO' | 'WARN' | 'ERROR' = rawLevel === 'ERROR' || rawLevel === 'FATAL'
      ? 'ERROR'
      : rawLevel === 'WARN' || rawLevel === 'WARNING'
        ? 'WARN'
        : 'INFO'
    entries.push({
      time: toNonEmptyString(item.gmtCreate),
      user: toNonEmptyString(item.userNick),
      level,
      content,
    })
  }
  return entries
}

/** Derive the clearest rejection or failure reason from workflow nodes, logs, and status metadata. */
function deriveRejectReason(
  realStatus: string | null,
  workflowStatusCode: string | null,
  workflowMessage: string | null,
  auditNodes: readonly DmsOrderAuditNode[],
  logs: readonly DmsOrderLogEntry[],
): string | null {
  const failedNode = auditNodes.find(node => node.status === 'FAIL' && node.comment.length > 0)
  if (failedNode !== undefined) return failedNode.comment

  const lowerReal = realStatus?.toLowerCase() ?? ''
  const upperWf = workflowStatusCode?.toUpperCase() ?? ''
  const isRejectedOrFailed = lowerReal === 'reject'
    || lowerReal === 'rejected'
    || lowerReal === 'fail'
    || lowerReal === 'failed'
    || upperWf === 'REJECT'
    || upperWf === 'REJECTED'
    || upperWf === 'FAIL'
    || upperWf === 'FAILED'

  if (isRejectedOrFailed) {
    for (let i = logs.length - 1; i >= 0; i -= 1) {
      const entry = logs[i]
      if (entry === undefined) continue
      const lower = entry.content.toLowerCase()
      if (entry.content.includes('拒绝') || entry.content.includes('失败') || lower.includes('reject') || lower.includes('fail')) {
        return entry.content
      }
    }
    if (workflowMessage !== null) return workflowMessage
  }
  return null
}

/**
 * Parse DMS `POST /order/detail` and optional check/workflow/audit/log responses
 * into a normalized {@link DmsOrderSummary}.
 * @param rawJson - raw JSON body from `POST /order/detail`.
 * @param rawCheckListJson - optional raw JSON body from `getTaskCheckList`.
 * @param supplements - optional workflow, audit-node, and operation-log JSON bodies.
 * @returns order summary including precheck status, approval workflow, SQL, and logs.
 */
export function parseDmsOrderDetail(
  rawJson: string,
  rawCheckListJson?: string | null,
  supplements?: DmsOrderDetailSupplements,
): DmsOrderSummary {
  const envelope = parseJsonRecord(rawJson, 'DMS order detail')
  if (envelope.success === false) {
    throw new DmsQueryError('gateway-error', pickEnvelopeError(envelope, 'Failed to load DMS order detail'))
  }
  const order = isRecord(envelope.root) ? envelope.root : envelope
  const orderId = toPositiveInt(order.id) ?? toPositiveInt(order.orderId)
  if (orderId === null) {
    throw new DmsQueryError('gateway-error', 'DMS order detail missing orderId')
  }

  const statusCode = toNonEmptyString(order.statusCode) ?? ''
  const statusDesc = toNonEmptyString(order.statusDesc) ?? statusCode
  const workflowStatusDesc = toNonEmptyString(order.workflowStatusDesc)
  const comment = toNonEmptyString(order.comment) ?? ''
  const committer = toNonEmptyString(order.committer)
  const gmtCreate = toNonEmptyString(order.gmtCreate)
  const gmtModified = toNonEmptyString(order.gmtModified)
  const workflowInstanceId = toPositiveInt(order.workflowInstanceId)
  const relatedUsers = parseNameList(order.relatedUserNickList)

  const extra = isRecord(order.pluginExtraData) ? order.pluginExtraData : null
  const param = isRecord(order.pluginParam) ? order.pluginParam : null
  const dcConfigDO = extra !== null && isRecord(extra.dcConfigDO) ? extra.dcConfigDO : null
  const dcTaskDO = extra !== null && isRecord(extra.dcTaskDO) ? extra.dcTaskDO : null
  const detailDO = extra !== null && isRecord(extra.detailDO) ? extra.detailDO : null
  const riskInfo = dcConfigDO !== null && isRecord(dcConfigDO.riskInfo) ? dcConfigDO.riskInfo : null
  const dbList = extra !== null && Array.isArray(extra.databaseList) ? extra.databaseList : []
  const firstDb = dbList.length > 0 && isRecord(dbList[0]) ? dbList[0] : null
  const dbBaseInfo = extra !== null && isRecord(extra.dbBaseInfo) ? extra.dbBaseInfo : null

  const realStatus = pickFirstString(extra, ['realStatus'])
  const taskId = toPositiveInt(dcConfigDO?.currentTaskId) ?? toPositiveInt(dcTaskDO?.id)
  const actualAffectRows = toNonNegativeInt(dcTaskDO?.actualAffectRows) ?? toNonNegativeInt(detailDO?.actualAffectRows)
  const estimateAffectRows = toNonNegativeInt(param?.estimateAffectRows) ?? toNonNegativeInt(detailDO?.estimateAffectRows)
  const execMode = pickFirstString(extra, ['execMode']) ?? pickFirstString(param, ['execMode'])
  const classifyDesc = pickFirstString(param, ['classifyDesc'])
  const execModeDesc = pickFirstString(param, ['execModeDesc'])
  const riskLevel = pickFirstString(riskInfo, ['riskLevel']) ?? pickFirstString(param, ['riskLevel'])

  const targetDbName = pickFirstString(firstDb, ['searchName', 'schemaName'])
    ?? pickFirstString(dbBaseInfo, ['dbFullName'])
  const targetEnvType = pickFirstString(firstDb, ['envType']) ?? pickFirstString(dbBaseInfo, ['envType'])
  const targetDbType = pickFirstString(firstDb, ['dbType']) ?? pickFirstString(dbBaseInfo, ['dbType'])

  const execSql = toNonBlankSql(detailDO?.exeSQL)
    ?? toNonBlankSql(detailDO?.execSQL)
    ?? toNonBlankSql(param?.execSql)
  const rollbackSql = toNonBlankSql(detailDO?.rbSQL)
    ?? toNonBlankSql(param?.rbSQL)

  let rawChecks: readonly unknown[] = []
  if (rawCheckListJson !== undefined && rawCheckListJson !== null && rawCheckListJson.trim().length > 0) {
    rawChecks = extractCheckListFromJson(rawCheckListJson) ?? []
  } else if (extra !== null && Array.isArray(extra.taskCheckDOList)) {
    rawChecks = extra.taskCheckDOList
  }

  const checks = parseCheckItems(rawChecks)
  const precheckFinished = checks.length > 0
    && checks.every(item => item.status !== 'RUNNING' && item.status !== 'UNKNOWN')
  const precheckPassed = precheckFinished && checks.every(item => item.status !== 'FAIL')
  const canSubmitApproval = statusCode.toLowerCase() === 'new' && precheckFinished && precheckPassed

  const wf = parseWorkflowSupplement(supplements?.workflowRaw)
  const auditNodes = parseAuditNodes(supplements?.auditRaw)
  const logs = parseOrderLogs(supplements?.logsRaw)
  const rejectReason = deriveRejectReason(realStatus, wf.workflowStatusCode, wf.workflowMessage, auditNodes, logs)

  return {
    orderId,
    statusCode,
    statusDesc,
    realStatus,
    workflowStatusDesc,
    comment,
    committer,
    gmtCreate,
    gmtModified,
    taskId,
    actualAffectRows,
    estimateAffectRows,
    execMode,
    classifyDesc,
    execModeDesc,
    riskLevel,
    targetDbName,
    targetEnvType,
    targetDbType,
    execSql,
    rollbackSql,
    relatedUsers,
    workflowInstanceId,
    workflowStatusCode: wf.workflowStatusCode,
    workflowMessage: wf.workflowMessage,
    riskReasons: wf.riskReasons,
    currentHandlers: wf.currentHandlers,
    rejectReason,
    auditNodes,
    logs,
    detailUrl: dmsOrderDetailUrl(orderId),
    checks,
    precheckFinished,
    precheckPassed,
    canSubmitApproval,
  }
}

/**
 * Parse DMS `getSubmitConfirmInfo` action response.
 * @param rawJson - raw JSON response body.
 * @returns confirmation summary shown before submitting approval.
 */
export function parseDmsSubmitConfirmInfo(rawJson: string): DmsOrderSubmitConfirmInfo {
  const envelope = parseJsonRecord(rawJson, 'DMS submit confirm info')
  if (envelope.success === false) {
    throw new DmsQueryError('gateway-error', pickEnvelopeError(envelope, 'Failed to load DMS submit confirm info'))
  }
  const data = isRecord(envelope.root) ? envelope.root : envelope
  return {
    dbNum: toNonNegativeInt(data.dbNum) ?? 0,
    sqlNum: toNonNegativeInt(data.sqlNum) ?? 0,
    sqlNumOfSuccess: toNonNegativeInt(data.sqlNumOfSuccess) ?? 0,
    totalAffectRows: toNonNegativeInt(data.totalAffectRows),
    estimateAffectRows: toNonNegativeInt(data.estimateAffectRows),
    ignoreAffectRows: data.ignoreAffectRows === true,
  }
}

/**
 * Validate a DMS order mutation acknowledgement requiring `success === true`.
 * @param rawJson - raw JSON response body.
 */
export function parseDmsActionAck(rawJson: string): void {
  const root = parseJsonRecord(rawJson, 'DMS order action')
  if (root.success !== true) {
    throw new DmsQueryError('gateway-error', pickEnvelopeError(root, 'DMS order action failed'))
  }
}

/**
 * Parse DMS `POST /order/list/commonSearch` into a normalized {@link DmsOrderListPage}.
 * @param rawJson - raw JSON response body.
 * @param pageNumber - requested 1-based page number.
 * @param pageSize - requested page size.
 * @returns normalized order items and total count.
 */
export function parseDmsOrderList(rawJson: string, pageNumber: number, pageSize: number): DmsOrderListPage {
  const envelope = parseJsonRecord(rawJson, 'DMS order list')
  if (envelope.success === false) {
    throw new DmsQueryError('gateway-error', pickEnvelopeError(envelope, 'Failed to load DMS order list'))
  }
  const root = envelope.root
  let rawItems: readonly unknown[] = []
  let totalCount: number | null = null
  if (Array.isArray(root)) {
    rawItems = root
    totalCount = toNonNegativeInt(envelope.totalCount) ?? toNonNegativeInt(envelope.count)
  } else if (isRecord(root)) {
    if (Array.isArray(root.result)) rawItems = root.result
    else if (Array.isArray(root.list)) rawItems = root.list
    const countVO = isRecord(root.countVO) ? root.countVO : null
    totalCount = toNonNegativeInt(countVO?.totalCount)
      ?? toNonNegativeInt(root.totalCount)
      ?? toNonNegativeInt(envelope.totalCount)
  }
  const items: DmsOrderListItem[] = []
  for (const entry of rawItems) {
    if (!isRecord(entry)) continue
    const orderId = toPositiveInt(entry.id) ?? toPositiveInt(entry.orderId)
    if (orderId === null) continue
    const pluginType = toNonEmptyString(entry.pluginType) ?? 'DC_COMMON'
    const statusCode = toNonEmptyString(entry.statusCode) ?? ''
    const statusDesc = toNonEmptyString(entry.statusDesc) ?? statusCode
    const handlerNames = Array.isArray(entry.handlerUserNickList)
      ? entry.handlerUserNickList.filter((name): name is string => typeof name === 'string' && name.trim().length > 0).map(name => name.trim())
      : []
    items.push({
      orderId,
      pluginType,
      comment: toNonEmptyString(entry.comment) ?? '',
      committer: toNonEmptyString(entry.committer),
      gmtCreate: toNonEmptyString(entry.gmtCreate),
      gmtModified: toNonEmptyString(entry.gmtModified),
      statusCode,
      statusDesc,
      handlerNames,
      detailUrl: dmsOrderUrlForPlugin(orderId, pluginType),
    })
  }
  return {
    items,
    totalCount: totalCount ?? items.length,
    pageNumber,
    pageSize,
  }
}
