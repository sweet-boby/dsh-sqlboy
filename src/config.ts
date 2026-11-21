/**
 * Plugin configuration: resolved once at load, never read from ambient state.
 * A missing field takes its documented default; a present-but-invalid field
 * fails loud at load so a profile typo cannot silently change what runs.
 *
 * @module dsh-sqlboy/config
 */

/** DBX clamps a single response to this many rows; asking for more is not possible. */
export const MAX_ROWS_CEILING = 1000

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
  }
}

/** Read an optional string field, rejecting any other type. */
function optionalString(record: Record<string, unknown>, key: string): string | null {
  const value = record[key]
  if (value === undefined || value === null) return null
  if (typeof value !== 'string') throw new Error('dsh-sqlboy: config.' + key + ' must be a string')
  return value.length === 0 ? null : value
}

/** Read an optional integer field, rejecting non-integers. */
function optionalInteger(record: Record<string, unknown>, key: string): number | null {
  const value = record[key]
  if (value === undefined || value === null) return null
  if (typeof value !== 'number' || !Number.isInteger(value)) {
    throw new Error('dsh-sqlboy: config.' + key + ' must be an integer')
  }
  return value
}

/** Read an optional boolean field, rejecting any other type. */
function optionalBoolean(record: Record<string, unknown>, key: string): boolean | null {
  const value = record[key]
  if (value === undefined || value === null) return null
  if (typeof value !== 'boolean') throw new Error('dsh-sqlboy: config.' + key + ' must be a boolean')
  return value
}
