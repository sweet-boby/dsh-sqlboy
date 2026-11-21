/**
 * Copy for the runner card. The card owns every sentence a user reads: the
 * Host half sends codes and verbatim external text, and this module turns them
 * into Chinese or English.
 *
 * @module dsh-sqlboy/client/i18n
 */

/** Dictionary keys used by the card. */
export type CopyKey =
  | 'run' | 'running' | 'cancel' | 'connection' | 'database' | 'defaultDatabase' | 'noConnections'
  | 'readOnly' | 'writable' | 'rows' | 'affected' | 'elapsed' | 'truncated' | 'serverMessages'
  | 'emptyResult' | 'error' | 'copy' | 'copied' | 'copyTsv' | 'copyJson' | 'copyMarkdown' | 'copyInsert'
  | 'table' | 'json' | 'raw' | 'notRun' | 'runHint' | 'close' | 'cellDetail' | 'statements'
  | 'toolUnavailable' | 'readOnlyBlocked' | 'emptySql' | 'tooManyStatements' | 'cancelled'
  | 'gatewayError' | 'unauthorized' | 'statementLimit'

const ZH: Record<CopyKey, string> = {
  run: '运行',
  running: '执行中…',
  cancel: '取消',
  connection: '连接',
  database: '数据库',
  defaultDatabase: '连接默认库',
  noConnections: '没有可用连接',
  readOnly: '只读',
  writable: '可写',
  rows: '行',
  affected: '行受影响',
  elapsed: '耗时',
  truncated: '结果已截断，可提高行数上限',
  serverMessages: '服务端消息',
  emptyResult: '执行成功，没有返回结果集',
  error: '执行失败',
  copy: '复制',
  copied: '已复制',
  copyTsv: '复制为 TSV',
  copyJson: '复制为 JSON',
  copyMarkdown: '复制为 Markdown',
  copyInsert: '复制为 VALUES',
  table: '表格',
  json: 'JSON',
  raw: '原始',
  notRun: '未运行',
  runHint: '⌘/Ctrl + Enter',
  close: '关闭',
  cellDetail: '单元格内容',
  statements: '条语句',
  toolUnavailable: 'DBX MCP 工具不可用',
  readOnlyBlocked: '只读模式只放行 SELECT 类语句',
  emptySql: '代码块里没有 SQL',
  tooManyStatements: '一个代码块里的语句太多',
  cancelled: '已取消',
  gatewayError: '数据库返回错误',
  unauthorized: '请求被拒绝，刷新页面后重试',
  statementLimit: '本块 {count} 条语句，上限 {limit} 条',
}

const EN: Record<CopyKey, string> = {
  run: 'Run',
  running: 'Running…',
  cancel: 'Cancel',
  connection: 'Connection',
  database: 'Database',
  defaultDatabase: 'Connection default',
  noConnections: 'No connections',
  readOnly: 'read-only',
  writable: 'writable',
  rows: 'rows',
  affected: 'rows affected',
  elapsed: 'took',
  truncated: 'Result truncated — raise the row limit',
  serverMessages: 'Server messages',
  emptyResult: 'Executed with no result set',
  error: 'Run failed',
  copy: 'Copy',
  copied: 'Copied',
  copyTsv: 'Copy as TSV',
  copyJson: 'Copy as JSON',
  copyMarkdown: 'Copy as Markdown',
  copyInsert: 'Copy as VALUES',
  table: 'Table',
  json: 'JSON',
  raw: 'Raw',
  notRun: 'Not run',
  runHint: '⌘/Ctrl + Enter',
  close: 'Close',
  cellDetail: 'Cell content',
  statements: 'statements',
  toolUnavailable: 'DBX MCP tool unavailable',
  readOnlyBlocked: 'Read-only mode runs SELECT-style statements only',
  emptySql: 'This block holds no SQL',
  tooManyStatements: 'Too many statements in one block',
  cancelled: 'Cancelled',
  gatewayError: 'The database reported an error',
  unauthorized: 'Request rejected — reload the page and retry',
  statementLimit: '{count} statements here, limit {limit}',
}

/** Failure-code copy for codes the card itself maps to a sentence. */
const FAILURE_KEYS: Record<string, CopyKey> = {
  'empty-sql': 'emptySql',
  'read-only-blocked': 'readOnlyBlocked',
  'too-many-statements': 'tooManyStatements',
  'tool-unavailable': 'toolUnavailable',
  unauthorized: 'unauthorized',
  cancelled: 'cancelled',
  'gateway-error': 'gatewayError',
}

/**
 * Pick the dictionary for a locale id.
 * @param locale - active locale id, for example 'zh' or 'en'.
 * @returns the copy table.
 */
export function dictionaryFor(locale: string): Record<CopyKey, string> {
  return locale.toLowerCase().startsWith('zh') ? ZH : EN
}

/**
 * Translate one key.
 * @param dictionary - the active copy table.
 * @param key - key to translate.
 * @returns the localized string.
 */
export function translate(dictionary: Record<CopyKey, string>, key: CopyKey): string {
  return dictionary[key]
}

/**
 * Fill one template's {name} placeholders.
 * @param template - dictionary entry carrying placeholders.
 * @param values - placeholder values by name.
 * @returns the filled string.
 */
export function fill(template: string, values: Record<string, string>): string {
  return template.replace(/\{(\w+)\}/g, (match, name: string) => values[name] ?? match)
}

/**
 * Localized headline for a failure code.
 * @param dictionary - the active copy table.
 * @param code - failure code from the Host half.
 * @returns the headline.
 */
export function failureHeadline(dictionary: Record<CopyKey, string>, code: string): string {
  const key = FAILURE_KEYS[code]
  return key === undefined ? dictionary.error : dictionary[key]
}

/**
 * The text shown after a failure headline. Verbatim external text (a driver
 * error) passes through; a code whose detail is mechanically derived is
 * re-composed in the active language.
 * @param dictionary - the active copy table.
 * @param code - failure code from the Host half.
 * @param detail - verbatim text from outside this plugin, or an empty string.
 * @param maxStatements - the deployment's per-block statement limit.
 * @returns the detail to display, possibly empty.
 */
export function failureDetail(
  dictionary: Record<CopyKey, string>,
  code: string,
  detail: string,
  maxStatements: number,
): string {
  if (code === 'too-many-statements') {
    return fill(dictionary.statementLimit, { count: detail, limit: String(maxStatements) })
  }
  if (code === 'tool-unavailable') return detail === 'tools' ? '' : detail
  if (code === 'empty-sql' || code === 'read-only-blocked' || code === 'cancelled' || code === 'unauthorized') {
    return ''
  }
  return detail
}
