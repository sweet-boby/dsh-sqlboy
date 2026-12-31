/**
 * Pure domain helpers for targeting Aliyun DMS (Data Management Service)
 * instances, parsing DMS HTTP and `onequery` WebSocket payloads, and reading
 * leading directive comments.
 *
 * Transport-free: neither browser bridges nor HTTP appear here.
 *
 * @module dsh-sqlboy/domain/dms-target
 */

import type { ColumnMeta } from './column-meta.js'
import type { ResultCell } from './result-set.js'
import { MAX_TABLES, type TableInfo } from './table-meta.js'

/** Prefix distinguishing DMS targets from DBX and SLS connection ids. */
export const DMS_CONNECTION_PREFIX = 'dms:'

/** Failure codes raised by pure DMS response parsers. */
export type DmsQueryErrorCode = 'gateway-error' | 'permission-denied'

/**
 * Domain error thrown when a DMS response or WebSocket frame reports a failure.
 * The gateway layer maps this into `GatewayError` without pulling application
 * imports into the domain layer.
 */
export class DmsQueryError extends Error {
  /**
   * @param code - failure class for the gateway layer to map.
   * @param message - verbatim error text from DMS.
   */
  constructor(readonly code: DmsQueryErrorCode, message: string) {
    super(message)
    this.name = 'DmsQueryError'
  }
}

/** Leading directive comment supported at the top of a DMS SQL block. */
const DIRECTIVE_LINE = /^(?:--|#)\s*(dms|env|database|db)\s*[:=]\s*(.+?)\s*$/iu

/** Error messages that indicate authorization or permission rejection. */
const PERMISSION_DENIED_PATTERN = /\b(?:no\s+permission|unauthorized|forbidden|access\s+denied|permission\s+denied|not\s+authorized)\b|无权限|没有权限|权限不足|未授权/iu

/** Leading DMS routing directives extracted from comments at the top of SQL text. */
export interface DmsDirective {
  /** Explicit `-- dms:` target, or `-- env:` fallback when `-- dms:` is absent. */
  readonly target: string | null
  /** Optional `-- database:` (or `-- db:`) schema name. */
  readonly database: string | null
}

/** One authorized database entry returned by DMS `datasource/my/database/query/min`. */
export interface DmsDatabaseEntry {
  readonly dbId: string
  readonly instanceId: string
  readonly alias: string
  readonly schemaName: string
  readonly dbType: string
  readonly envType: string
  readonly host: string | null
  readonly port: string | null
  readonly idc: string | null
  readonly catalogName: string | null
  readonly permTypes: readonly string[]
}

/** Parsed result of DMS `GetSqlConsolePrecheckResult`. */
export interface DmsPrecheckResult {
  readonly authorized: boolean
  readonly reviewBlock: boolean
  readonly maxReturnRow: number | null
  readonly sqlTypes: readonly string[]
  readonly errorMessage: string | null
}

/** Column descriptor sent inside a DMS `onequery` WebSocket `META` frame. */
export interface DmsWsColumnMeta {
  readonly columnLabel?: string
  readonly columnName?: string
  readonly columnTypeName?: string
  readonly nullable?: boolean
  readonly tableName?: string
}

/** One frame sent by the DMS `onequery` WebSocket endpoint. */
export interface DmsWsFrame {
  readonly type?: string
  readonly attributes?: Record<string, unknown>
  readonly columnMetas?: readonly DmsWsColumnMeta[]
  readonly rows?: readonly (readonly unknown[])[]
  readonly message?: string | null
  readonly lastResult?: boolean
}

/**
 * Normalized query result returned by {@link parseDmsWsResult}.
 * Structurally compatible with `GatewayResult` so gateways can return it directly.
 */
export interface DmsParsedResult {
  readonly columns: readonly string[]
  readonly rows: readonly (readonly ResultCell[])[]
  readonly rowCount: number
  readonly affectedRows: number | null
  readonly truncated: boolean
  readonly ragged: boolean
  readonly truncatedCells: number
  readonly messages: readonly string[]
  readonly columnMeta?: readonly ColumnMeta[] | undefined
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

/** Read a trimmed non-empty string from a string/number field, or null. */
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
    return Number.isFinite(value) && value > 0 ? Math.floor(value) : null
  }
  if (typeof value === 'string' && /^\d+$/u.test(value.trim())) {
    const num = Number(value.trim())
    return Number.isFinite(num) && num > 0 ? num : null
  }
  return null
}

/** Parse a non-negative integer from a number or numeric string, or null. */
function toNonNegativeInt(value: unknown): number | null {
  if (typeof value === 'number') {
    return Number.isFinite(value) && value >= 0 ? Math.floor(value) : null
  }
  if (typeof value === 'string' && /^\d+$/u.test(value.trim())) {
    const num = Number(value.trim())
    return Number.isFinite(num) && num >= 0 ? num : null
  }
  return null
}

/**
 * Whether a connection id refers to an Aliyun DMS target.
 * @param id - connection id from the card or wire payload.
 * @returns true when the id starts with `dms:`.
 */
export function isDmsConnectionId(id: string): boolean {
  return id.startsWith(DMS_CONNECTION_PREFIX)
}

/**
 * Encode a DMS instance id and database engine type into a single connection id.
 * @param instanceId - DMS instance id.
 * @param dbType - DMS database engine type, for example `mysql` or `polardb`.
 * @returns encoded connection id in the form `dms:<instanceId>:<dbType>`.
 */
export function encodeDmsConnectionId(instanceId: string, dbType: string): string {
  return DMS_CONNECTION_PREFIX + instanceId + ':' + dbType
}

/**
 * Decode a DMS connection id back into instance id and database engine type.
 * @param id - candidate connection id.
 * @returns decoded fields, or null when the id is malformed.
 */
export function decodeDmsConnectionId(id: string): { readonly instanceId: string; readonly dbType: string } | null {
  if (!id.startsWith(DMS_CONNECTION_PREFIX)) return null
  const rest = id.slice(DMS_CONNECTION_PREFIX.length)
  const parts = rest.split(':')
  if (parts.length !== 2) return null
  const instanceId = (parts[0] ?? '').trim()
  const dbType = (parts[1] ?? '').trim()
  if (instanceId.length === 0 || dbType.length === 0) return null
  return { instanceId, dbType }
}

/**
 * Whether a DMS `envType` represents a production environment.
 * @param envType - environment label from DMS, or null/undefined.
 * @returns true for `product` or `prod` (case-insensitive).
 */
export function isProdEnvType(envType: string | null | undefined): boolean {
  if (envType === null || envType === undefined) return false
  const lower = envType.trim().toLowerCase()
  return lower === 'product' || lower === 'prod'
}

/**
 * Extract leading `--`/`#` DMS routing directives from a SQL block.
 * Stops at the first non-blank, non-comment line so body comments are ignored.
 * If `-- env:` is present without `-- dms:`, `target` receives the env value.
 * @param sql - raw SQL block text.
 * @returns extracted target and database directives.
 */
export function extractDmsDirective(sql: string): DmsDirective {
  const lines = sql.replace(/\r\n/g, '\n').split('\n')
  let target: string | null = null
  let env: string | null = null
  let database: string | null = null

  for (const line of lines) {
    const trimmed = line.trim()
    if (trimmed.length === 0) continue
    if (!trimmed.startsWith('--') && !trimmed.startsWith('#')) break
    const match = DIRECTIVE_LINE.exec(trimmed)
    if (match === null) continue
    const key = (match[1] ?? '').toLowerCase()
    const value = (match[2] ?? '').trim()
    if (value.length === 0) continue
    switch (key) {
      case 'dms': target = value; break
      case 'env': env = value; break
      case 'database':
      case 'db': database = value; break
    }
  }

  return {
    target: target ?? env,
    database,
  }
}

/** Collect normalized permission code strings from a DMS database record. */
function collectPermTypes(record: Record<string, unknown>): string[] {
  const perms: string[] = []
  const seen = new Set<string>()
  const add = (value: unknown): void => {
    const code = toNonEmptyString(value)
    if (code === null || seen.has(code)) return
    seen.add(code)
    perms.push(code)
  }
  if (Array.isArray(record.permTypeList)) {
    for (const item of record.permTypeList) add(item)
  }
  add(record.permType)
  return perms
}

/**
 * Parse `POST https://dms.aliyun.com/datasource/my/database/query/min`.
 * Retains only entries carrying query permission (`'1'`) and deduplicates by `dbId`.
 * @param rawJson - raw JSON response body.
 * @returns authorized database entries.
 */
export function parseDmsMyDatabases(rawJson: string): DmsDatabaseEntry[] {
  const payload = parseJsonRecord(rawJson, 'DMS database list')
  if (!Array.isArray(payload.root)) return []

  const entries: DmsDatabaseEntry[] = []
  const seen = new Set<string>()

  for (const item of payload.root) {
    if (!isRecord(item)) continue
    const dbId = toNonEmptyString(item.dbId)
    const instanceId = toNonEmptyString(item.instanceId)
    const schemaName = toNonEmptyString(item.schemaName)
    if (dbId === null || instanceId === null || schemaName === null) continue
    if (seen.has(dbId)) continue

    const permTypes = collectPermTypes(item)
    if (!permTypes.includes('1')) continue
    seen.add(dbId)

    const alias = toNonEmptyString(item.alias)
      ?? toNonEmptyString(item.instanceAlias)
      ?? schemaName
    const dbType = (toNonEmptyString(item.dbType) ?? 'mysql').toLowerCase()
    const envType = toNonEmptyString(item.envType) ?? ''

    entries.push({
      dbId,
      instanceId,
      alias,
      schemaName,
      dbType,
      envType,
      host: toNonEmptyString(item.host),
      port: toNonEmptyString(item.port),
      idc: toNonEmptyString(item.idc) ?? toNonEmptyString(item.regionId),
      catalogName: toNonEmptyString(item.catalogName),
      permTypes,
    })
  }

  return entries
}

/**
 * Parse `POST https://dms.aliyun.com/meta/table/list/name`.
 * @param rawJson - raw JSON response body shaped `{ root: { [name]: { ___cm__comment?: string } } }`.
 * @returns table descriptors capped at {@link MAX_TABLES}.
 */
export function parseDmsTableMap(rawJson: string): TableInfo[] {
  const payload = parseJsonRecord(rawJson, 'DMS table list')
  if (!isRecord(payload.root)) return []

  const tables: TableInfo[] = []
  for (const [name, meta] of Object.entries(payload.root)) {
    if (tables.length >= MAX_TABLES) break
    const trimmedName = name.trim()
    if (trimmedName.length === 0) continue
    const comment = isRecord(meta) && typeof meta.___cm__comment === 'string'
      ? meta.___cm__comment.trim()
      : ''
    tables.push({
      name: trimmedName,
      comment,
      kind: '',
    })
  }
  return tables
}

/** Locate the inner `Data` record inside a DMS `GetSqlConsolePrecheckResult` envelope. */
function unwrapPrecheckData(root: Record<string, unknown>): Record<string, unknown> | null {
  if (isRecord(root.data)) {
    if (isRecord(root.data.Data)) return root.data.Data
    const first = root.data['0']
    if (isRecord(first) && isRecord(first.data) && isRecord(first.data.Data)) {
      return first.data.Data
    }
  }
  if (isRecord(root.Data)) return root.Data
  return null
}

/**
 * Parse `GetSqlConsolePrecheckResult` (`data.Data` or `data['0'].data.Data`).
 * Fails closed (`authorized: false`) when `AuthorizationResult.Authorized` is not `true`.
 * @param rawJson - raw JSON response body.
 * @returns authorization, review block, row ceiling, SQL types, and any error message.
 */
export function parseDmsPrecheck(rawJson: string): DmsPrecheckResult {
  const root = parseJsonRecord(rawJson, 'DMS precheck')
  const payload = unwrapPrecheckData(root)
  const rootError = pickFirstString(root, ['message', 'Message', 'ErrorMessage', 'errorMessage', 'code'])

  if (payload === null) {
    return {
      authorized: false,
      reviewBlock: false,
      maxReturnRow: null,
      sqlTypes: [],
      errorMessage: rootError,
    }
  }

  const authResult = isRecord(payload.AuthorizationResult) ? payload.AuthorizationResult : null
  const reviewResult = isRecord(payload.SqlReviewResult) ? payload.SqlReviewResult : null
  const attributes = isRecord(payload.Attributes) ? payload.Attributes : null

  const authorized = authResult?.Authorized === true
  const reviewBlock = reviewResult?.ReviewBlock === true
  const maxReturnRow = attributes !== null ? toPositiveInt(attributes.ResultSetMaxReturnRow) : null

  const sqlTypes: string[] = []
  if (Array.isArray(payload.SqlInfoList)) {
    for (const item of payload.SqlInfoList) {
      if (!isRecord(item)) continue
      const sqlType = toNonEmptyString(item.SqlType)
      if (sqlType !== null) sqlTypes.push(sqlType.toUpperCase())
    }
  }

  const payloadError = pickFirstString(payload, ['ErrorMessage', 'Message', 'message'])
  let errorMessage: string | null = null
  if (!authorized) {
    errorMessage = pickFirstString(authResult, ['ErrorMessage', 'Message', 'Reason', 'Desc', 'Detail', 'Tip'])
      ?? payloadError
      ?? rootError
  } else if (reviewBlock) {
    errorMessage = pickFirstString(reviewResult, ['ErrorMessage', 'Message', 'Reason', 'BlockReason', 'Desc'])
      ?? payloadError
      ?? rootError
  } else if (payload.Success === false || root.success === false || root.Success === false) {
    errorMessage = payloadError ?? rootError
  }

  return {
    authorized,
    reviewBlock,
    maxReturnRow,
    sqlTypes,
    errorMessage,
  }
}

/** Convert one DMS WebSocket cell value into a {@link ResultCell}. */
function toResultCell(value: unknown): ResultCell {
  if (value === null || value === undefined) return { text: 'NULL', isNull: true }
  if (typeof value === 'string') return { text: value, isNull: false }
  if (typeof value === 'object') {
    try {
      return { text: JSON.stringify(value), isNull: false }
    } catch (err) {
      void err
      return { text: String(value), isNull: false }
    }
  }
  return { text: String(value), isNull: false }
}

/**
 * Convert DMS `onequery` WebSocket frames (`META`, `ROWS`, `EOF`, `ERROR`)
 * into a {@link DmsParsedResult}.
 * @param frames - frames received for one `QUERY` command.
 * @param maxRows - caller row ceiling (values `<= 0` disable the cap).
 * @param maxReturnRow - server `ResultSetMaxReturnRow` ceiling from precheck, or null.
 * @returns normalized result set matching `GatewayResult`.
 */
export function parseDmsWsResult(
  frames: readonly DmsWsFrame[],
  maxRows: number,
  maxReturnRow: number | null,
): DmsParsedResult {
  const columns: string[] = []
  const columnMeta: ColumnMeta[] = []
  const rows: ResultCell[][] = []
  const messages: string[] = []

  let sourceRowCount = 0
  let totalRowCount: number | null = null
  let affectedRows: number | null = null
  let truncatedFlag = false

  for (const frame of frames) {
    const type = typeof frame.type === 'string' ? frame.type.trim().toUpperCase() : ''

    if (type === 'ERROR') {
      const msg = toNonEmptyString(frame.message) ?? 'DMS query error'
      const code: DmsQueryErrorCode = PERMISSION_DENIED_PATTERN.test(msg)
        ? 'permission-denied'
        : 'gateway-error'
      throw new DmsQueryError(code, msg)
    }

    if (isRecord(frame.attributes)) {
      const count = toNonNegativeInt(frame.attributes.TotalRowCount)
      if (count !== null) totalRowCount = count
      const affected = toNonNegativeInt(frame.attributes.AffectedRows)
        ?? toNonNegativeInt(frame.attributes.UpdateCount)
      if (affected !== null) affectedRows = affected
      if (frame.attributes.Truncated === true || frame.attributes.Truncated === 'true') {
        truncatedFlag = true
      }
    }

    if (type === 'META' && Array.isArray(frame.columnMetas) && frame.columnMetas.length > 0) {
      columns.length = 0
      columnMeta.length = 0
      for (const meta of frame.columnMetas) {
        const label = toNonEmptyString(meta.columnLabel)
        const rawColumnName = toNonEmptyString(meta.columnName)
        const name = label ?? rawColumnName ?? ''
        const sourceColumn = label !== null && rawColumnName !== null && label.toLowerCase() !== rawColumnName.toLowerCase()
          ? rawColumnName
          : undefined
        columns.push(name)
        columnMeta.push({
          name,
          type: typeof meta.columnTypeName === 'string' ? meta.columnTypeName : '',
          nullable: typeof meta.nullable === 'boolean' ? meta.nullable : null,
          defaultValue: null,
          comment: '',
          primaryKey: false,
          table: typeof meta.tableName === 'string' ? meta.tableName : '',
          ...(sourceColumn !== undefined ? { sourceColumn } : {}),
        })
      }
    } else if (type === 'ROWS' && Array.isArray(frame.rows)) {
      sourceRowCount += frame.rows.length
      for (const rawRow of frame.rows) {
        if (maxRows > 0 && rows.length >= maxRows) break
        rows.push(rawRow.map(toResultCell))
      }
    } else if (type === 'EOF') {
      const msg = toNonEmptyString(frame.message)
      if (msg !== null) messages.push(msg)
    }
  }

  const ragged = columns.length > 0
    ? rows.some(row => row.length !== columns.length)
    : rows.some(row => row.length > 0)

  const hitMaxRows = maxRows > 0 && sourceRowCount >= maxRows
  const hitMaxReturn = maxReturnRow !== null && maxReturnRow > 0 && (
    rows.length >= maxReturnRow
    || sourceRowCount >= maxReturnRow
    || (totalRowCount !== null && totalRowCount >= maxReturnRow)
  )
  const moreOnServer = totalRowCount !== null && totalRowCount > rows.length
  const truncated = truncatedFlag || hitMaxRows || hitMaxReturn || moreOnServer

  const base: DmsParsedResult = {
    columns,
    rows,
    rowCount: rows.length,
    affectedRows,
    truncated,
    ragged,
    truncatedCells: 0,
    messages,
  }
  return columnMeta.length > 0 ? { ...base, columnMeta } : base
}

/** Find the first column index matching any lower-cased header alias. */
function findColumnIndex(headers: readonly string[], aliases: readonly string[]): number {
  for (const alias of aliases) {
    const idx = headers.indexOf(alias)
    if (idx >= 0) return idx
  }
  return -1
}

/** Parse a `Null` cell from `DESCRIBE` into a boolean or null. */
function parseNullableFlag(cell: ResultCell | undefined): boolean | null {
  if (cell === undefined || cell.isNull) return null
  const upper = cell.text.trim().toUpperCase()
  if (upper === 'YES' || upper === 'Y' || upper === 'TRUE' || upper === '1') return true
  if (upper === 'NO' || upper === 'N' || upper === 'FALSE' || upper === '0') return false
  return null
}

/**
 * Parse `DESCRIBE <table>` result rows into catalog {@link ColumnMeta} entries.
 * @param result - normalized query result from `DESCRIBE`.
 * @param tableName - table name stamped onto each returned column.
 * @returns column descriptors, empty when the result lacks a `Field` column.
 */
export function parseDmsDescribeRows(result: DmsParsedResult, tableName: string): ColumnMeta[] {
  const headers = result.columns.map(col => col.trim().toLowerCase())
  const fieldIdx = findColumnIndex(headers, ['field', 'column_name'])
  if (fieldIdx < 0) return []

  const typeIdx = findColumnIndex(headers, ['type', 'column_type'])
  const nullIdx = findColumnIndex(headers, ['null', 'is_nullable'])
  const keyIdx = findColumnIndex(headers, ['key', 'column_key'])
  const defaultIdx = findColumnIndex(headers, ['default', 'column_default'])
  const extraIdx = findColumnIndex(headers, ['extra'])
  const collationIdx = findColumnIndex(headers, ['collation'])
  const commentIdx = findColumnIndex(headers, ['comment', 'column_comment'])

  const columns: ColumnMeta[] = []
  for (const row of result.rows) {
    const fieldCell = row[fieldIdx]
    if (fieldCell === undefined || fieldCell.isNull) continue
    const name = fieldCell.text.trim()
    if (name.length === 0) continue

    const typeCell = typeIdx >= 0 ? row[typeIdx] : undefined
    const nullCell = nullIdx >= 0 ? row[nullIdx] : undefined
    const keyCell = keyIdx >= 0 ? row[keyIdx] : undefined
    const defaultCell = defaultIdx >= 0 ? row[defaultIdx] : undefined
    const extraCell = extraIdx >= 0 ? row[extraIdx] : undefined
    const collationCell = collationIdx >= 0 ? row[collationIdx] : undefined
    const commentCell = commentIdx >= 0 ? row[commentIdx] : undefined

    const keyRaw = keyCell !== undefined && !keyCell.isNull ? keyCell.text.trim().toUpperCase() : ''
    const extraRaw = extraCell !== undefined && !extraCell.isNull ? extraCell.text.trim() : ''
    const collationRaw = collationCell !== undefined && !collationCell.isNull ? collationCell.text.trim() : ''
    const collation = collationRaw.length > 0 && collationRaw.toUpperCase() !== 'NULL' ? collationRaw : ''

    columns.push({
      name,
      type: typeCell !== undefined && !typeCell.isNull ? typeCell.text : '',
      nullable: parseNullableFlag(nullCell),
      defaultValue: defaultCell !== undefined && !defaultCell.isNull ? defaultCell.text : null,
      comment: commentCell !== undefined && !commentCell.isNull ? commentCell.text : '',
      primaryKey: keyRaw.includes('PRI') || keyRaw === 'YES',
      table: tableName,
      ...(keyRaw.length > 0 ? { key: keyRaw } : {}),
      ...(extraRaw.length > 0 ? { extra: extraRaw } : {}),
      ...(collation.length > 0 ? { collation } : {}),
    })
  }
  return columns
}

/**
 * Extract DDL text from column 1 (`Create Table` / `Create View`) of a
 * `SHOW CREATE` result.
 * @param result - normalized query result from `SHOW CREATE`.
 * @returns DDL text plus truncation flag, or null when no DDL text is present.
 */
export function parseDmsShowCreateRows(result: DmsParsedResult): { text: string; truncated: boolean } | null {
  const firstRow = result.rows[0]
  if (firstRow === undefined) return null

  const createIdx = result.columns.findIndex(col => /^create\s+/iu.test(col.trim()))
  const ddlIdx = createIdx >= 0 ? createIdx : 1
  const cell = firstRow[ddlIdx]
  if (cell === undefined || cell.isNull || cell.text.trim().length === 0) return null

  return {
    text: cell.text,
    truncated: result.truncated,
  }
}
