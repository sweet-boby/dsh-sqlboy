/**
 * Aliyun SLS (Simple Log Service) gateway backed by the `aliyun sls` CLI plugin.
 *
 * Maps SLS concepts onto {@link SqlGateway}:
 * - Connections = SLS Projects (`sls:<region>:<projectName>`)
 * - Databases = Logstores / MetricStores / StoreViews in that project
 * - Tables / Columns = Logstore index configuration + built-in fields
 * - Execute = `aliyun sls query --format=json` (SQL analysis, SPL scan, or log search)
 *
 * @module dsh-sqlboy/infrastructure/sls/sls-sql-gateway
 */

import type {
  DescribeTableCommand, ExecuteCommand, GatewayResult, ListTablesCommand, SqlGateway,
} from '../../application/ports.js'
import { GatewayError } from '../../application/ports.js'
import type { ColumnMeta } from '../../domain/column-meta.js'
import type { ConnectionTarget, ResultCell } from '../../domain/result-set.js'
import { decodeSlsConnectionId, encodeSlsConnectionId, parseSlsQuery } from '../../domain/sls-query.js'
import type { TableInfo } from '../../domain/table-meta.js'
import type { SlsCliRunner } from './sls-cli-runner.js'

/** Construction options for {@link SlsSqlGateway}. */
export interface SlsGatewayOptions {
  /** Subprocess runner invoking `aliyun`. */
  readonly runner: SlsCliRunner
  /** Optional `aliyun` CLI profile name. */
  readonly profile: string | null
  /** Optional default region; null discovers projects across all regions. */
  readonly region: string | null
  /** Default time-range expression when neither card nor directive supplies one. */
  readonly defaultTimeRange: string
}

/** Built-in SLS fields always queryable on a Logstore. */
const BUILTIN_FIELDS: readonly { readonly name: string; readonly type: string }[] = [
  { name: '__time__', type: 'long' },
  { name: '__source__', type: 'text' },
  { name: '__topic__', type: 'text' },
]

/** Shape of the `meta` object returned by `aliyun sls query --format=json`. */
interface SlsQueryMeta {
  readonly hasSQL?: boolean
  readonly keys?: readonly unknown[]
  readonly columnTypes?: readonly unknown[]
  readonly limited?: number
  readonly progress?: string
  readonly isAccurate?: boolean
  readonly processedRows?: number
  readonly processedBytes?: number
}

/** Parse JSON safely, returning null on invalid input. */
function tryParseJson(text: string): Record<string, unknown> | null {
  const trimmed = text.trim()
  if (trimmed.length === 0) return null
  try {
    const parsed: unknown = JSON.parse(trimmed)
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
      ? parsed as Record<string, unknown>
      : null
  } catch {
    return null
  }
}

/**
 * Extract the verbatim error code/message from an `aliyun sls` failure payload.
 * @param stdout - captured CLI stdout.
 * @param stderr - captured CLI stderr.
 * @returns concise external error text.
 */
export function parseSlsCliError(stdout: string, stderr: string): string {
  for (const stream of [stdout, stderr]) {
    const obj = tryParseJson(stream)
    if (obj === null) continue
    const code = typeof obj.errorCode === 'string' ? obj.errorCode.trim() : ''
    const message = typeof obj.errorMessage === 'string'
      ? obj.errorMessage.trim()
      : typeof obj.message === 'string'
        ? obj.message.trim()
        : ''
    if (code.length > 0 && message.length > 0) return code + ': ' + message
    if (message.length > 0) return message
    if (code.length > 0) return code
  }
  const fallback = (stderr.trim().length > 0 ? stderr : stdout).trim()
  return fallback.length > 0 ? fallback : 'aliyun sls command failed'
}

/**
 * Parse `aliyun sls project list` / `list-all` JSON into connection targets.
 * @param stdout - captured JSON stdout.
 * @returns SLS project targets carrying region-qualified ids.
 */
export function parseSlsProjects(stdout: string): ConnectionTarget[] {
  const obj = tryParseJson(stdout)
  if (obj === null || !Array.isArray(obj.projects)) return []
  const targets: ConnectionTarget[] = []
  for (const entry of obj.projects) {
    if (typeof entry !== 'object' || entry === null) continue
    const rec = entry as Record<string, unknown>
    const projectName = typeof rec.projectName === 'string' && rec.projectName.trim().length > 0
      ? rec.projectName.trim()
      : typeof rec.name === 'string' && rec.name.trim().length > 0
        ? rec.name.trim()
        : ''
    if (projectName.length === 0) continue
    const region = typeof rec.region === 'string' && rec.region.trim().length > 0 ? rec.region.trim() : null
    const description = typeof rec.description === 'string' && rec.description.trim().length > 0 ? rec.description.trim() : null
    targets.push({
      id: encodeSlsConnectionId(projectName, region),
      name: projectName,
      type: 'sls',
      host: region,
      port: null,
      database: null,
      description,
    })
  }
  return targets
}

/**
 * Parse `aliyun sls logstore list --format=json` output.
 * @param stdout - captured JSON stdout.
 * @returns non-empty logstore names.
 */
export function parseSlsLogstores(stdout: string): string[] {
  const obj = tryParseJson(stdout)
  if (obj === null || !Array.isArray(obj.logstores)) return []
  return obj.logstores
    .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
    .map(item => item.trim())
}

/**
 * Parse `aliyun sls index get --format=json` into column metadata entries,
 * appending SLS built-in fields (`__time__`, `__source__`, `__topic__`) when absent.
 * @param stdout - captured JSON stdout.
 * @param logstore - logstore name used to stamp each column entry.
 * @returns column metadata list.
 */
export function parseSlsIndexColumns(stdout: string, logstore: string): ColumnMeta[] {
  const obj = tryParseJson(stdout)
  const columns: ColumnMeta[] = []
  const seen = new Set<string>()
  const keys = obj !== null && typeof obj.keys === 'object' && obj.keys !== null && !Array.isArray(obj.keys)
    ? obj.keys as Record<string, unknown>
    : null
  if (keys !== null) {
    for (const [name, rawEntry] of Object.entries(keys)) {
      if (name.length === 0) continue
      const entry = typeof rawEntry === 'object' && rawEntry !== null ? rawEntry as Record<string, unknown> : {}
      const type = typeof entry.type === 'string' && entry.type.length > 0 ? entry.type : 'text'
      const alias = typeof entry.alias === 'string' ? entry.alias.trim() : ''
      const comment = alias.length > 0 ? alias : entry.doc_value === false ? 'search-only' : ''
      seen.add(name.toLowerCase())
      columns.push({
        name,
        type,
        nullable: true,
        defaultValue: null,
        comment,
        primaryKey: false,
        table: logstore,
      })
    }
  }
  for (const field of BUILTIN_FIELDS) {
    if (seen.has(field.name.toLowerCase())) continue
    columns.push({
      name: field.name,
      type: field.type,
      nullable: true,
      defaultValue: null,
      comment: '',
      primaryKey: false,
      table: logstore,
    })
  }
  return columns
}

/** Convert one JSON cell value into a {@link ResultCell}. */
function toCell(value: unknown): ResultCell {
  if (value === undefined || value === null) return { text: 'NULL', isNull: true }
  if (typeof value === 'string') return { text: value, isNull: false }
  if (typeof value === 'object') return { text: JSON.stringify(value), isNull: false }
  return { text: String(value), isNull: false }
}

/**
 * Parse `aliyun sls query --format=json` into a {@link GatewayResult}.
 *
 * When `meta.hasSQL` is true, `meta.keys` defines the exact result columns so
 * synthetic SLS wrapper fields (`__source__`, `__time___0`) are omitted.
 * @param stdout - captured JSON stdout.
 * @param maxRows - requested row limit used to detect search truncation.
 * @returns normalized gateway result.
 */
export function parseSlsQueryResponse(stdout: string, maxRows: number): GatewayResult {
  const obj = tryParseJson(stdout)
  if (obj === null) {
    throw new GatewayError('gateway-error', parseSlsCliError(stdout, ''))
  }
  if (obj.success === false) {
    throw new GatewayError('gateway-error', parseSlsCliError(stdout, ''))
  }
  const meta = (typeof obj.meta === 'object' && obj.meta !== null && !Array.isArray(obj.meta)
    ? obj.meta
    : {}) as SlsQueryMeta
  const dataRows: Record<string, unknown>[] = Array.isArray(obj.data)
    ? obj.data.filter((item): item is Record<string, unknown> => typeof item === 'object' && item !== null && !Array.isArray(item))
    : []

  const metaKeys = Array.isArray(meta.keys)
    ? meta.keys.filter((key): key is string => typeof key === 'string' && key.length > 0)
    : []

  const columns: string[] = []
  if (meta.hasSQL === true && metaKeys.length > 0) {
    columns.push(...metaKeys)
  } else {
    const seen = new Set<string>()
    const add = (key: string): void => {
      if (key.length === 0 || seen.has(key)) return
      seen.add(key)
      columns.push(key)
    }
    if (dataRows.some(row => Object.prototype.hasOwnProperty.call(row, '__time__'))) add('__time__')
    for (const key of metaKeys) add(key)
    for (const row of dataRows) {
      for (const key of Object.keys(row)) add(key)
    }
  }

  const rows = dataRows.map(row => columns.map(col => toCell(row[col])))

  let columnMeta: ColumnMeta[] | undefined
  if (meta.hasSQL === true && Array.isArray(meta.keys) && Array.isArray(meta.columnTypes) && meta.keys.length === meta.columnTypes.length) {
    columnMeta = meta.keys.map((key, index) => ({
      name: String(key),
      type: String(meta.columnTypes?.[index] ?? ''),
      nullable: null,
      defaultValue: null,
      comment: '',
      primaryKey: false,
      table: '',
    }))
  }

  const truncated = meta.hasSQL === true
    ? (typeof meta.limited === 'number' && rows.length >= meta.limited) || meta.progress === 'Incomplete'
    : rows.length >= Math.min(100, Math.max(1, maxRows)) || meta.progress === 'Incomplete'

  const messages: string[] = []
  if (typeof meta.progress === 'string' && meta.progress.length > 0 && meta.progress !== 'Complete') {
    messages.push('progress: ' + meta.progress)
  }
  if (meta.isAccurate === false) {
    messages.push('isAccurate: false')
  }
  if (typeof meta.processedRows === 'number' && meta.processedRows > 0) {
    const bytesPart = typeof meta.processedBytes === 'number'
      ? ', processedBytes: ' + String(meta.processedBytes)
      : ''
    messages.push('processedRows: ' + String(meta.processedRows) + bytesPart)
  }

  return {
    columns,
    rows,
    rowCount: rows.length,
    affectedRows: null,
    truncated,
    ragged: false,
    truncatedCells: 0,
    messages,
    ...(columnMeta !== undefined ? { columnMeta } : {}),
  }
}

/** Aliyun SLS implementation of {@link SqlGateway}. */
export class SlsSqlGateway implements SqlGateway {
  constructor(private readonly options: SlsGatewayOptions) {}

  /** Build optional `--region=` and `--profile=` global flags. */
  private globalArgs(region: string | null): string[] {
    const args: string[] = []
    const effectiveRegion = region ?? this.options.region
    if (effectiveRegion !== null) args.push('--region=' + effectiveRegion)
    if (this.options.profile !== null) args.push('--profile=' + this.options.profile)
    return args
  }

  /** @inheritdoc */
  async listConnections(signal: AbortSignal): Promise<ConnectionTarget[]> {
    if (this.options.region !== null) {
      const res = await this.options.runner.exec(
        ['sls', 'project', 'list', '--size=500', '--format=json', ...this.globalArgs(this.options.region)],
        signal,
      )
      if (res.exitCode !== 0) throw new GatewayError('gateway-error', parseSlsCliError(res.stdout, res.stderr))
      return parseSlsProjects(res.stdout)
    }
    const allRes = await this.options.runner.exec(
      ['sls', 'project', 'list-all', '--size=500', '--format=json', ...this.globalArgs(null)],
      signal,
    )
    if (allRes.exitCode === 0) return parseSlsProjects(allRes.stdout)
    if (signal.aborted) throw new GatewayError('cancelled', '')
    const fallbackRes = await this.options.runner.exec(
      ['sls', 'project', 'list', '--size=500', '--format=json', ...this.globalArgs(null)],
      signal,
    )
    if (fallbackRes.exitCode !== 0) throw new GatewayError('gateway-error', parseSlsCliError(fallbackRes.stdout, fallbackRes.stderr))
    return parseSlsProjects(fallbackRes.stdout)
  }

  /** @inheritdoc */
  async listDatabases(connectionId: string, signal: AbortSignal): Promise<string[]> {
    const target = decodeSlsConnectionId(connectionId)
    if (target === null) return []
    const res = await this.options.runner.exec(
      ['sls', 'logstore', 'list', '--project=' + target.project, '--size=500', '--format=json', ...this.globalArgs(target.region)],
      signal,
    )
    if (res.exitCode !== 0) throw new GatewayError('gateway-error', parseSlsCliError(res.stdout, res.stderr))
    return parseSlsLogstores(res.stdout)
  }

  /** @inheritdoc */
  async listTables(command: ListTablesCommand, _signal: AbortSignal): Promise<TableInfo[]> {
    if (command.database === null || command.database.length === 0) return []
    return [{ name: command.database, kind: 'LOGSTORE', comment: '' }]
  }

  /** @inheritdoc */
  async describeTable(command: DescribeTableCommand, signal: AbortSignal): Promise<ColumnMeta[]> {
    const target = decodeSlsConnectionId(command.connectionId)
    const logstore = (command.database ?? '').trim() || command.table.table.trim()
    if (target === null || logstore.length === 0) return []
    const res = await this.options.runner.exec(
      [
        'sls', 'index', 'get',
        '--project=' + target.project,
        '--logstore=' + logstore,
        '--format=json',
        ...this.globalArgs(target.region),
      ],
      signal,
    )
    if (res.exitCode !== 0) throw new GatewayError('gateway-error', parseSlsCliError(res.stdout, res.stderr))
    return parseSlsIndexColumns(res.stdout, logstore)
  }

  /** SLS Logstores do not expose SQL DDL. */
  readTableDdl(_command: DescribeTableCommand, _signal: AbortSignal): Promise<{ text: string; truncated: boolean } | null> {
    return Promise.resolve(null)
  }

  /** @inheritdoc */
  async execute(command: ExecuteCommand, signal: AbortSignal): Promise<GatewayResult> {
    const target = decodeSlsConnectionId(command.connectionId)
    if (target === null) throw new GatewayError('gateway-error', 'Invalid SLS project connection')
    const parsed = parseSlsQuery(command.sql)
    if (parsed.query.length === 0) throw new GatewayError('empty-sql', '')
    const logstore = (command.database ?? '').trim() || parsed.logstore || ''
    if (logstore.length === 0) throw new GatewayError('gateway-error', 'SLS logstore is required')

    const args = [
      'sls', 'query',
      '--project=' + target.project,
      '--logstore=' + logstore,
      '--query=' + parsed.query,
      '--format=json',
    ]

    const explicitRange = (command.timeRange ?? '').trim()
    if (explicitRange.length > 0) {
      args.push('--time-range=' + explicitRange)
    } else if (parsed.from !== null && parsed.to !== null) {
      args.push('--from=' + parsed.from, '--to=' + parsed.to)
    } else {
      args.push('--time-range=' + (parsed.timeRange ?? this.options.defaultTimeRange))
    }

    if (parsed.mode === 'search') {
      args.push('--line=' + String(Math.min(100, Math.max(1, command.maxRows))))
      args.push('--reverse=true')
    }

    const topic = (command.topic ?? '').trim() || parsed.topic || ''
    if (topic.length > 0) args.push('--topic=' + topic)

    const powerSql = command.powerSql ?? parsed.powerSql
    if (powerSql === true) args.push('--power-sql=true')

    args.push(...this.globalArgs(target.region ?? parsed.region))

    const res = await this.options.runner.exec(args, signal)
    if (res.exitCode !== 0) throw new GatewayError('gateway-error', parseSlsCliError(res.stdout, res.stderr))
    return parseSlsQueryResponse(res.stdout, command.maxRows)
  }
}
