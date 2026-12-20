/**
 * Pure domain helpers for recognising Aliyun SLS (Simple Log Service) queries,
 * parsing optional header directives, and encoding SLS project targets into
 * the shared connection-id namespace.
 *
 * Transport-free: neither the CLI binary nor HTTP appears here.
 *
 * @module dsh-sqlboy/domain/sls-query
 */

/** Prefix distinguishing SLS project targets from DBX connection ids. */
export const SLS_CONNECTION_PREFIX = 'sls:'

/** Fence info strings treated as Aliyun SLS queries. Compared lower-cased. */
export const SLS_LANGUAGES: readonly string[] = ['sls', 'sls-sql', 'slssql', 'aliyun-sls', 'spl']

/** Built-in time-range presets offered by the card toolbar for SLS queries. */
export const SLS_TIME_RANGE_PRESETS = [
  'last_15m',
  'last_1h',
  'last_6h',
  'last_24h',
  'last_3d',
  'last_7d',
  'today',
  'yesterday',
] as const

/** One built-in SLS time-range preset. */
export type SlsTimeRangePreset = (typeof SLS_TIME_RANGE_PRESETS)[number]

/** Query execution mode detected from an SLS statement. */
export type SlsQueryMode = 'sql' | 'spl' | 'search'

const SLS_LANGUAGE_SET = new Set(SLS_LANGUAGES)

/** Leading directive comment supported at the top of an SLS query block. */
const DIRECTIVE_LINE = /^(?:--|#)\s*(project|logstore|region|time[-_]?range|from|to|topic|power[-_]?sql)\s*[:=]\s*(.+?)\s*$/iu

/** Standard SQL statement verbs that disqualify an unlabelled pipe expression from SLS sniffing. */
const STANDARD_SQL_VERB = /^(?:select|with|insert|update|delete|create|alter|drop|show|describe|desc|explain|use|set|begin|commit|rollback|merge|replace|truncate)\b/iu

/** SLS SQL/SPL verbs recognized on the right-hand side of a single pipe separator. */
const SLS_RHS_VERB = /^(?:select\b|with\s+(?:recursive\s+)?[a-z_]\w*\s+as\s*\(|where\b|extend\b|project(?:-away|-rename)?\b|parse-(?:json|regexp|csv|kv|delimiter)\b|stats\b|sort\b|limit\b|top\b|fields\b|eval\b|keep\b|unnest\b|pack-fields\b|set\s+session\b)/iu

/** Optional leading `set session ...;` clause allowed before SQL/SPL on the RHS of a pipe. */
const SET_SESSION_PREFIX = /^set\s+session\s+[^;]+;\s*/iu

/** Parsed SLS query body plus any header directives extracted from leading comments. */
export interface ParsedSlsQuery {
  /** Query text with leading comment/directive lines removed. */
  readonly query: string
  /** Detected execution mode for CLI argument selection and toolbar badges. */
  readonly mode: SlsQueryMode
  /** Optional `-- project:` directive. */
  readonly project: string | null
  /** Optional `-- logstore:` directive. */
  readonly logstore: string | null
  /** Optional `-- region:` directive. */
  readonly region: string | null
  /** Optional `-- time-range:` directive. */
  readonly timeRange: string | null
  /** Optional `-- from:` directive. */
  readonly from: string | null
  /** Optional `-- to:` directive. */
  readonly to: string | null
  /** Optional `-- topic:` directive. */
  readonly topic: string | null
  /** Optional `-- power-sql:` directive. */
  readonly powerSql: boolean | null
}

/**
 * Whether a connection id refers to an Aliyun SLS project target.
 * @param id - connection id from the card or wire payload.
 * @returns true when the id carries the `sls:` prefix.
 */
export function isSlsConnectionId(id: string): boolean {
  return id.startsWith(SLS_CONNECTION_PREFIX)
}

/**
 * Encode an SLS project and optional region into a single connection id.
 * @param project - SLS project name.
 * @param region - SLS region id, or null when unspecified.
 * @returns encoded connection id starting with `sls:`.
 */
export function encodeSlsConnectionId(project: string, region: string | null): string {
  return SLS_CONNECTION_PREFIX + (region ?? '') + ':' + project
}

/**
 * Decode an SLS connection id back into region and project name.
 * @param id - candidate connection id.
 * @returns decoded fields, or null when the id is malformed.
 */
export function decodeSlsConnectionId(id: string): { readonly region: string | null; readonly project: string } | null {
  if (!id.startsWith(SLS_CONNECTION_PREFIX)) return null
  const rest = id.slice(SLS_CONNECTION_PREFIX.length)
  const sep = rest.indexOf(':')
  if (sep < 0) return null
  const rawRegion = rest.slice(0, sep).trim()
  const project = rest.slice(sep + 1).trim()
  if (project.length === 0) return null
  return { region: rawRegion.length > 0 ? rawRegion : null, project }
}

/**
 * Whether a fence info string names Aliyun SLS.
 * @param label - the fence info string, or the banner label printed by the Host.
 * @returns true when the label belongs to {@link SLS_LANGUAGES}.
 */
export function isSlsLanguage(label: string | undefined): boolean {
  if (label === undefined) return false
  return SLS_LANGUAGE_SET.has(label.trim().toLowerCase())
}

/**
 * Locate the first single `|` separator outside quotes and comments, skipping `||`.
 * @param text - query text with leading comment lines already stripped.
 * @returns index of the pipe separator, or -1 when none exists.
 */
function findFirstPipe(text: string): number {
  let quote: string | null = null
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]
    if (quote !== null) {
      if (ch === '\\') {
        i += 1
        continue
      }
      if (ch === quote) quote = null
      continue
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      quote = ch
      continue
    }
    if (ch === '|') {
      if (text[i + 1] === '|') {
        i += 1
        continue
      }
      return i
    }
  }
  return -1
}

/** Detect whether an SLS query body uses SQL analytics, SPL scan, or log search. */
function detectMode(query: string): SlsQueryMode {
  const pipe = findFirstPipe(query)
  if (pipe >= 0) {
    const rhs = query.slice(pipe + 1).trim().replace(SET_SESSION_PREFIX, '')
    return /^(?:select|with)\b/iu.test(rhs) ? 'sql' : 'spl'
  }
  return /^(?:select|with)\b/iu.test(query) ? 'sql' : 'search'
}

/** Parse a boolean directive value such as true/false/1/0/yes/no. */
function parseBooleanDirective(raw: string): boolean | null {
  const lower = raw.trim().toLowerCase()
  if (lower === 'true' || lower === '1' || lower === 'yes') return true
  if (lower === 'false' || lower === '0' || lower === 'no') return false
  return null
}

/**
 * Parse an SLS query block, stripping leading blank and `--`/`#` comment lines
 * while extracting optional directives. Leading comments must be removed before
 * calling `aliyun sls query`, which rejects queries starting with `--`.
 * @param raw - raw text from the fenced code block or editor.
 * @returns normalized query body, detected mode, and extracted directives.
 */
export function parseSlsQuery(raw: string): ParsedSlsQuery {
  const normalized = raw.replace(/\r\n/g, '\n').trim()
  const lines = normalized.length === 0 ? [] : normalized.split('\n')

  let project: string | null = null
  let logstore: string | null = null
  let region: string | null = null
  let timeRange: string | null = null
  let from: string | null = null
  let to: string | null = null
  let topic: string | null = null
  let powerSql: boolean | null = null

  let startIndex = 0
  while (startIndex < lines.length) {
    const trimmed = (lines[startIndex] ?? '').trim()
    if (trimmed.length === 0) {
      startIndex += 1
      continue
    }
    if (!trimmed.startsWith('--') && !trimmed.startsWith('#')) break
    const match = DIRECTIVE_LINE.exec(trimmed)
    if (match !== null) {
      const key = (match[1] ?? '').toLowerCase().replace(/[-_]/g, '')
      const value = (match[2] ?? '').trim()
      if (value.length > 0) {
        switch (key) {
          case 'project': project = value; break
          case 'logstore': logstore = value; break
          case 'region': region = value; break
          case 'timerange': timeRange = value; break
          case 'from': from = value; break
          case 'to': to = value; break
          case 'topic': topic = value; break
          case 'powersql': powerSql = parseBooleanDirective(value); break
        }
      }
    }
    startIndex += 1
  }

  const query = lines.slice(startIndex).join('\n').trim()
  return {
    query,
    mode: query.length === 0 ? 'search' : detectMode(query),
    project,
    logstore,
    region,
    timeRange,
    from,
    to,
    topic,
    powerSql,
  }
}

/**
 * Whether unlabelled or generically labelled text looks like an Aliyun SLS query.
 * @param text - code block text content.
 * @returns true when the block should be treated as an SLS query.
 */
export function looksLikeSlsQuery(text: string): boolean {
  if (text.length === 0 || text.length > 200_000) return false
  const parsed = parseSlsQuery(text)
  if (parsed.query.length === 0) return false
  if (parsed.project !== null || parsed.logstore !== null) return true
  if (/^\*\s*\|/u.test(parsed.query)) return true
  const pipe = findFirstPipe(parsed.query)
  if (pipe < 0) return false
  const lhs = parsed.query.slice(0, pipe).trim()
  if (STANDARD_SQL_VERB.test(lhs)) return false
  const rhs = parsed.query.slice(pipe + 1).trim()
  return SLS_RHS_VERB.test(rhs)
}
