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
  | 'gatewayError' | 'unauthorized' | 'statementLimit' | 'needsDatabase' | 'unknownTable'
  | 'raggedRows' | 'truncatedCells'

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
  needsDatabase: '这个连接没有默认库：先在上面的下拉里选一个库',
  unknownTable: '表不在当前库里：确认上面的库选择，或用 库名.表名 全限定',
  raggedRows: '有行的列数和表头不一致（单元格里含 | 或换行），已按原样展开',
  truncatedCells: '{count} 个单元格超过 transport 上限被截断',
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
  needsDatabase: 'This connection has no default database — pick one above',
  unknownTable: 'That table is not in the selected database — check the picker or qualify it',
  raggedRows: 'Some rows do not match the header width (a cell held | or a newline); shown as-is',
  truncatedCells: '{count} cells were cut at the transport limit',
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

/** MySQL server codes whose remedy is on screen, next to the error itself. */
const HINTS: readonly { readonly pattern: RegExp; readonly key: CopyKey }[] = [
  { pattern: /ERROR 1046.*No database selected/iu, key: 'needsDatabase' },
  { pattern: /ERROR 1146.*doesn't exist/iu, key: 'unknownTable' },
]

/**
 * A localized next step for a database error the user can fix in the card.
 * @param dictionary - the active copy table.
 * @param detail - verbatim error text from the Host half.
 * @returns the hint, or an empty string when none applies.
 */
export function failureHint(dictionary: Record<CopyKey, string>, detail: string): string {
  for (const { pattern, key } of HINTS) {
    if (pattern.test(detail)) return dictionary[key]
  }
  return ''
}
