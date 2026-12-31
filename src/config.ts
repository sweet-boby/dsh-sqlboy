/**
 * Plugin configuration: resolved once at load, never read from ambient state.
 * A missing field takes its documented default; a present-but-invalid field
 * fails loud at load so a profile typo cannot silently change what runs.
 *
 * @module dsh-sqlboy/config
 */

/** DBX clamps a single response to this many rows; asking for more is not possible. */
export const MAX_ROWS_CEILING = 1000

/** Default relative time range for Aliyun SLS queries when omitted. */
export const DEFAULT_SLS_TIME_RANGE = 'last_1h'

/** Default timeout for one `aliyun sls` CLI invocation, in milliseconds. */
export const DEFAULT_SLS_TIMEOUT_MS = 60_000

/** Maximum allowed timeout for one `aliyun sls` CLI invocation, in milliseconds. */
export const MAX_SLS_TIMEOUT_MS = 600_000

/** Default idle lifetime for an agent-managed DMS browser tab/space, in milliseconds. */
export const DEFAULT_DMS_IDLE_TIMEOUT_MS = 900_000

/** Default execution timeout for one DMS query, in milliseconds. */
export const DEFAULT_DMS_QUERY_TIMEOUT_MS = 60_000

const MIN_DMS_IDLE_TIMEOUT_MS = 10_000
const MAX_DMS_IDLE_TIMEOUT_MS = 3_600_000
const MIN_DMS_QUERY_TIMEOUT_MS = 1_000
const MAX_DMS_QUERY_TIMEOUT_MS = 600_000

/** Browser transport selection for Aliyun DMS integration. */
export type DmsDriverOption = 'auto' | 'cdp' | 'ego-browser'

const DMS_DRIVERS: ReadonlySet<string> = new Set<DmsDriverOption>(['auto', 'cdp', 'ego-browser'])

/** Resolved, validated Aliyun DMS browser integration configuration. */
export interface ResolvedDmsConfig {
  /** Whether Aliyun DMS discovery and query execution are enabled. */
  readonly enabled: boolean
  /** Transport strategy for connecting to the DMS browser session. */
  readonly driver: DmsDriverOption
  /** Explicit Chrome DevTools Protocol HTTP endpoint, or null for the default. */
  readonly cdpUrl: string | null
  /** Explicit path to the `ego-browser` binary, or null to discover automatically. */
  readonly cliPath: string | null
  /** Refuse non-read DMS statements even when global `readOnly` is false. */
  readonly readOnly: boolean
  /** Restrict discovered DMS databases to production environments only. */
  readonly prodOnly: boolean
  /** Whether DMS result headers may be enriched via catalog lookups. */
  readonly columnMetadata: boolean
  /** Whether opt-in DMS Data Change Order (`DC_COMMON`) routes and UI are enabled. */
  readonly changeOrder: boolean
  /** Idle timeout before closing an agent-created DMS tab or task space, in milliseconds. */
  readonly idleTimeoutMs: number
  /** Per-query timeout for DMS execution, in milliseconds. */
  readonly queryTimeoutMs: number
}

/** Resolved, validated Aliyun SLS CLI integration configuration. */
export interface ResolvedSlsConfig {
  /** Whether Aliyun SLS project discovery and query execution are enabled. */
  readonly enabled: boolean
  /** Explicit path to the `aliyun` binary, or null to discover from PATH/common locations. */
  readonly cliPath: string | null
  /** Optional `aliyun` CLI profile name (`--profile`). */
  readonly profile: string | null
  /** Optional default region (`--region`); null discovers projects across all regions. */
  readonly region: string | null
  /** Optional project name preselected for SLS code blocks. */
  readonly defaultProject: string | null
  /** Optional logstore name preselected for SLS code blocks. */
  readonly defaultLogstore: string | null
  /** Default time range passed to `aliyun sls query --time-range=...`. */
  readonly defaultTimeRange: string
  /** Per-command execution timeout in milliseconds. */
  readonly timeoutMs: number
}

/** Resolved, validated plugin configuration. */
export interface ResolvedConfig {
  /** mcp-client namespace of the DBX server. */
  readonly serverName: string
  /** Rows requested when the card does not choose a ceiling. */
  readonly maxRows: number
  /** Refuse anything that is not a read statement. */
  readonly readOnly: boolean
  /** Statements allowed in one code block. */
  readonly maxStatements: number
  /** Whether result headers may be enriched from the database catalog. */
  readonly columnMetadata: boolean
  /** Whether the editor completes table and column names from the catalog. */
  readonly completion: boolean
  /** Connection preselected in the card. */
  readonly defaultConnectionId: string | null
  /** Database preselected in the card. */
  readonly defaultDatabase: string | null
  /** Aliyun SLS CLI integration settings. */
  readonly sls: ResolvedSlsConfig
  /** Aliyun DMS browser integration settings. */
  readonly dms: ResolvedDmsConfig
}

const SERVER_NAME_PATTERN = /^[A-Za-z0-9_-]{1,32}$/

/**
 * Validate the raw cordis config.
 * @param raw - the config object from the profile patch, or undefined.
 * @returns the resolved configuration.
 * @throws Error when a present field is out of range, naming the field.
 */
export function resolveConfig(raw: unknown): ResolvedConfig {
  if (raw === undefined || raw === null) raw = {}
  if (typeof raw !== 'object') throw new Error('dsh-sqlboy: config must be an object')
  const record = raw as Record<string, unknown>
  const serverName = optionalString(record, 'serverName') ?? 'dbx'
  if (!SERVER_NAME_PATTERN.test(serverName)) {
    throw new Error('dsh-sqlboy: config.serverName must match [A-Za-z0-9_-]{1,32}')
  }
  const maxRows = optionalInteger(record, 'maxRows') ?? 100
  if (maxRows < 1 || maxRows > MAX_ROWS_CEILING) {
    throw new Error('dsh-sqlboy: config.maxRows must be between 1 and ' + String(MAX_ROWS_CEILING))
  }
  const maxStatements = optionalInteger(record, 'maxStatements') ?? 1
  if (maxStatements < 1 || maxStatements > 50) {
    throw new Error('dsh-sqlboy: config.maxStatements must be between 1 and 50')
  }
  return {
    serverName,
    maxRows,
    readOnly: optionalBoolean(record, 'readOnly') ?? true,
    maxStatements,
    columnMetadata: optionalBoolean(record, 'columnMetadata') ?? true,
    completion: optionalBoolean(record, 'completion') ?? true,
    defaultConnectionId: optionalString(record, 'defaultConnectionId'),
    defaultDatabase: optionalString(record, 'defaultDatabase'),
    sls: resolveSlsConfig(record.sls),
    dms: resolveDmsConfig(record.dms),
  }
}

/** Validate the optional `config.sls` object. */
function resolveSlsConfig(raw: unknown): ResolvedSlsConfig {
  if (raw === undefined || raw === null) raw = {}
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('dsh-sqlboy: config.sls must be an object')
  }
  const record = raw as Record<string, unknown>
  const timeoutMs = optionalInteger(record, 'timeoutMs', 'config.sls.') ?? DEFAULT_SLS_TIMEOUT_MS
  if (timeoutMs < 1000 || timeoutMs > MAX_SLS_TIMEOUT_MS) {
    throw new Error('dsh-sqlboy: config.sls.timeoutMs must be between 1000 and ' + String(MAX_SLS_TIMEOUT_MS))
  }
  return {
    enabled: optionalBoolean(record, 'enabled', 'config.sls.') ?? true,
    cliPath: optionalString(record, 'cliPath', 'config.sls.'),
    profile: optionalString(record, 'profile', 'config.sls.'),
    region: optionalString(record, 'region', 'config.sls.'),
    defaultProject: optionalString(record, 'defaultProject', 'config.sls.'),
    defaultLogstore: optionalString(record, 'defaultLogstore', 'config.sls.'),
    defaultTimeRange: optionalString(record, 'defaultTimeRange', 'config.sls.') ?? DEFAULT_SLS_TIME_RANGE,
    timeoutMs,
  }
}

/** Validate the optional `config.dms` object. */
function resolveDmsConfig(raw: unknown): ResolvedDmsConfig {
  if (raw === undefined || raw === null) raw = {}
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('dsh-sqlboy: config.dms must be an object')
  }
  const record = raw as Record<string, unknown>
  const driver = optionalDmsDriver(record)
  const cdpUrl = optionalHttpUrl(record, 'cdpUrl', 'config.dms.')
  const idleTimeoutMs = optionalInteger(record, 'idleTimeoutMs', 'config.dms.') ?? DEFAULT_DMS_IDLE_TIMEOUT_MS
  if (idleTimeoutMs < MIN_DMS_IDLE_TIMEOUT_MS || idleTimeoutMs > MAX_DMS_IDLE_TIMEOUT_MS) {
    throw new Error(
      'dsh-sqlboy: config.dms.idleTimeoutMs must be between '
      + String(MIN_DMS_IDLE_TIMEOUT_MS) + ' and ' + String(MAX_DMS_IDLE_TIMEOUT_MS),
    )
  }
  const queryTimeoutMs = optionalInteger(record, 'queryTimeoutMs', 'config.dms.') ?? DEFAULT_DMS_QUERY_TIMEOUT_MS
  if (queryTimeoutMs < MIN_DMS_QUERY_TIMEOUT_MS || queryTimeoutMs > MAX_DMS_QUERY_TIMEOUT_MS) {
    throw new Error(
      'dsh-sqlboy: config.dms.queryTimeoutMs must be between '
      + String(MIN_DMS_QUERY_TIMEOUT_MS) + ' and ' + String(MAX_DMS_QUERY_TIMEOUT_MS),
    )
  }
  return {
    enabled: optionalBoolean(record, 'enabled', 'config.dms.') ?? false,
    driver,
    cdpUrl,
    cliPath: optionalString(record, 'cliPath', 'config.dms.'),
    readOnly: optionalBoolean(record, 'readOnly', 'config.dms.') ?? true,
    prodOnly: optionalBoolean(record, 'prodOnly', 'config.dms.') ?? false,
    columnMetadata: optionalBoolean(record, 'columnMetadata', 'config.dms.') ?? false,
    changeOrder: optionalBoolean(record, 'changeOrder', 'config.dms.') ?? false,
    idleTimeoutMs,
    queryTimeoutMs,
  }
}

/** Read and validate `config.dms.driver`. */
function optionalDmsDriver(record: Record<string, unknown>): DmsDriverOption {
  const value = record.driver
  if (value === undefined || value === null) return 'auto'
  if (typeof value !== 'string' || !DMS_DRIVERS.has(value)) {
    throw new Error('dsh-sqlboy: config.dms.driver must be one of auto, cdp, ego-browser')
  }
  return value as DmsDriverOption
}

/** Read an optional HTTP/HTTPS URL field, rejecting invalid schemes or syntax. */
function optionalHttpUrl(record: Record<string, unknown>, key: string, prefix: string): string | null {
  const value = optionalString(record, key, prefix)
  if (value === null) return null
  let parsed: URL
  try {
    parsed = new URL(value)
  } catch {
    throw new Error('dsh-sqlboy: ' + prefix + key + ' must be a valid http or https URL')
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('dsh-sqlboy: ' + prefix + key + ' must use http or https')
  }
  return value
}

/** Read an optional string field, rejecting any other type. */
function optionalString(record: Record<string, unknown>, key: string, prefix = 'config.'): string | null {
  const value = record[key]
  if (value === undefined || value === null) return null
  if (typeof value !== 'string') throw new Error('dsh-sqlboy: ' + prefix + key + ' must be a string')
  return value.length === 0 ? null : value
}

/** Read an optional integer field, rejecting non-integers. */
function optionalInteger(record: Record<string, unknown>, key: string, prefix = 'config.'): number | null {
  const value = record[key]
  if (value === undefined || value === null) return null
  if (typeof value !== 'number' || !Number.isInteger(value)) {
    throw new Error('dsh-sqlboy: ' + prefix + key + ' must be an integer')
  }
  return value
}

/** Read an optional boolean field, rejecting any other type. */
function optionalBoolean(record: Record<string, unknown>, key: string, prefix = 'config.'): boolean | null {
  const value = record[key]
  if (value === undefined || value === null) return null
  if (typeof value !== 'boolean') throw new Error('dsh-sqlboy: ' + prefix + key + ' must be a boolean')
  return value
}
