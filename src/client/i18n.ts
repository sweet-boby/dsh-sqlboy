/**
 * Copy for the runner card. The card owns every sentence a user reads: the
 * Host half sends codes and verbatim external text, and this module turns them
 * into Chinese or English.
 *
 * @module dsh-sqlboy/client/i18n
 */

/** Dictionary keys used by the card. */
export type CopyKey =
  | 'run' | 'runSelection' | 'running' | 'cancel' | 'connection' | 'database' | 'defaultDatabase'
  | 'noConnections' | 'readOnly' | 'writable' | 'rows' | 'affected' | 'elapsed' | 'truncated'
  | 'serverMessages' | 'emptyResult' | 'error' | 'copy' | 'copied' | 'copyTsv' | 'copyJson'
  | 'copyMarkdown' | 'copyInsert' | 'table' | 'json' | 'raw' | 'notRun' | 'runHint' | 'close'
  | 'cellDetail' | 'cellJsonFormatted' | 'statements' | 'toolUnavailable' | 'readOnlyBlocked' | 'emptySql'
  | 'tooManyStatements' | 'cancelled' | 'gatewayError' | 'unauthorized' | 'statementLimit'
  | 'needsDatabase' | 'unknownTable' | 'raggedRows' | 'truncatedCells'
  | 'runStatement' | 'ambiguousSelection' | 'selection' | 'multiStatementHint' | 'columnInfo' | 'columnMenuTitle' | 'columnName'
  | 'columnType' | 'columnDefault' | 'columnComment' | 'columnNullable' | 'columnPrimary' | 'columnSource'
  | 'yes' | 'no' | 'copyColumnName' | 'copyColumnValues' | 'sortAsc' | 'sortDesc' | 'sortClear'
  | 'filterColumn' | 'filterApply' | 'filterClear' | 'hideColumn' | 'showAllColumns'
  | 'tableDetails' | 'tableStructure' | 'tableDdl' | 'metadataLoading' | 'metadataFailed' | 'metadataHostUnavailable' | 'noTableColumns' | 'noTableDdl' | 'partialTableDdl'
  | 'showDateTime' | 'showTimestamp' | 'resetView' | 'filterSummary' | 'hiddenSummary' | 'resizeHint' | 'emptyComment'
  | 'copyColumnComment' | 'catalogFailed' | 'catalogStale'
  | 'edit' | 'showOriginal' | 'editing' | 'modified' | 'revert' | 'editHint' | 'originalHint'
  | 'searchConnections' | 'noMatchingConnections' | 'searchDatabases' | 'noMatchingDatabases'
  | 'loadingTargets' | 'loadingDatabases' | 'resultView' | 'copyFormat' | 'copyFailed' | 'noRows' | 'cancelledHint'
  | 'revertHint' | 'editorLabel' | 'editorHint' | 'completionNeedsDatabase'

const ZH: Record<CopyKey, string> = {
  loadingTargets: '正在加载连接…',
  loadingDatabases: '正在加载数据库…',
  resultView: '查询结果',
  copyFormat: '复制格式',
  copyFailed: '无法写入剪贴板',
  noRows: '没有匹配的记录',
  cancelledHint: '已停止等待结果；数据库端可能仍在执行。',
  run: '运行',
  runSelection: '运行选中语句',
  runStatement: '运行第 {number} 条语句',
  ambiguousSelection: '无法定位到单条语句，请只选中一条 SQL 的一部分',
  running: '执行中…',
  cancel: '取消',
  connection: '连接',
  database: '数据库',
  defaultDatabase: '连接默认库',
  searchConnections: '搜索连接名称或主机地址',
  noMatchingConnections: '没有匹配的连接',
  searchDatabases: '搜索数据库',
  noMatchingDatabases: '没有匹配的数据库',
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
  runHint: '⌘/Ctrl + Enter；只选中一条 SQL 的一部分即可运行整条',
  close: '关闭',
  cellDetail: '单元格内容',
  cellJsonFormatted: '格式化 JSON',
  statements: '条语句',
  toolUnavailable: 'DBX MCP 工具不可用',
  readOnlyBlocked: '只读模式只放行 SELECT 类语句',
  emptySql: '代码块里没有 SQL',
  tooManyStatements: '一个代码块里的语句太多',
  cancelled: '已取消',
  gatewayError: '数据库返回错误',
  unauthorized: '请求被拒绝，刷新页面后重试',
  statementLimit: '本块 {count} 条语句，上限 {limit} 条：用鼠标选中一条再运行',
  needsDatabase: '这个连接没有默认库：先在运行栏选一个库',
  unknownTable: '表不在当前库里：确认运行栏选中的库，或用 库名.表名 全限定',
  raggedRows: '有行的列数和表头不一致（单元格里含 | 或换行），已按原样展开',
  truncatedCells: '{count} 个单元格超过 transport 上限被截断',
  selection: '选中',
  multiStatementHint: '本块有多条语句：点行首运行按钮，或选中一条语句的一部分',
  columnInfo: '列信息',
  columnMenuTitle: '列信息与操作',
  columnName: '列名',
  columnType: '类型',
  columnComment: '注释',
  columnNullable: '可空',
  columnDefault: '默认值',
  columnPrimary: '主键',
  columnSource: '来源表',
  yes: '是',
  no: '否',
  copyColumnName: '复制列名',
  copyColumnValues: '复制整列',
  sortAsc: '升序排列',
  sortDesc: '降序排列',
  sortClear: '清除排序',
  filterColumn: '筛选此列',
  filterApply: '应用',
  filterClear: '清除筛选',
  hideColumn: '隐藏此列',
  showAllColumns: '显示全部列',
  tableDetails: '表结构 / DDL',
  tableStructure: '表结构',
  tableDdl: 'DDL',
  metadataLoading: '正在读取表信息…',
  metadataFailed: '无法读取表信息',
  metadataHostUnavailable: '当前 DSH Web 进程未加载表详情接口。请重启 DSH Web 后刷新页面，再执行查询。',
  noTableColumns: '未返回字段信息',
  noTableDdl: '当前连接不支持读取 DDL',
  partialTableDdl: 'DDL 超过 DBX 返回长度限制，以下为截断内容',
  showDateTime: '转日期',
  showTimestamp: '看原值',
  resetView: '重置视图',
  filterSummary: '筛选中 {shown}/{total} 行',
  hiddenSummary: '已隐藏 {count} 列',
  resizeHint: '拖动调整列宽，双击自适应',
  emptyComment: '（无注释）',
  copyColumnComment: '复制注释',
  catalogFailed: '列信息不可用（{reason}）：类型与注释不显示',
  catalogStale: '列信息不可用：Host 半是旧版本，重启 DSH 后生效',
  edit: '编辑',
  showOriginal: '原文',
  editing: '编辑中',
  modified: '已修改',
  revert: '还原',
  editHint: '在这段 SQL 上修改后运行；AI 的原文不会被改动',
  originalHint: '切回 AI 的原文；草稿会保留，再点编辑继续改',
  revertHint: '丢掉修改，恢复成 AI 给的 SQL',
  editorLabel: 'SQL 编辑器',
  completionNeedsDatabase: '此连接没有默认库。请在运行栏选择数据库，或写成「库名.表名」来补全字段。',
  editorHint: '⌘/Ctrl+Enter 运行 · Alt+/ 补全 · Esc 回原文',
}

const EN: Record<CopyKey, string> = {
  loadingTargets: 'Loading connections…',
  loadingDatabases: 'Loading databases…',
  resultView: 'Query result',
  copyFormat: 'Copy format',
  copyFailed: 'Could not write to clipboard',
  noRows: 'No matching rows',
  cancelledHint: 'Stopped waiting for results; the database may still be running the query.',
  run: 'Run',
  runSelection: 'Run selected statement',
  runStatement: 'Run statement {number}',
  ambiguousSelection: 'Could not identify one statement. Select text within one SQL statement.',
  running: 'Running…',
  cancel: 'Cancel',
  connection: 'Connection',
  database: 'Database',
  defaultDatabase: 'Connection default',
  searchConnections: 'Search by name or host',
  noMatchingConnections: 'No matching connections',
  searchDatabases: 'Search databases',
  noMatchingDatabases: 'No matching databases',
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
  runHint: '⌘/Ctrl + Enter; select part of one SQL statement to run it',
  close: 'Close',
  cellDetail: 'Cell content',
  cellJsonFormatted: 'Format JSON',
  statements: 'statements',
  toolUnavailable: 'DBX MCP tool unavailable',
  readOnlyBlocked: 'Read-only mode runs SELECT-style statements only',
  emptySql: 'This block holds no SQL',
  tooManyStatements: 'Too many statements in one block',
  cancelled: 'Cancelled',
  gatewayError: 'The database reported an error',
  unauthorized: 'Request rejected — reload the page and retry',
  statementLimit: '{count} statements here, limit {limit} — select one with the mouse',
  needsDatabase: 'This connection has no default database — pick one in the run toolbar',
  unknownTable: 'That table is not in the selected database — check the picker or qualify it',
  raggedRows: 'Some rows do not match the header width (a cell held | or a newline); shown as-is',
  truncatedCells: '{count} cells were cut at the transport limit',
  selection: 'selection',
  multiStatementHint: 'This block holds several statements — use a line run button or select part of one statement',
  columnInfo: 'Column info',
  columnMenuTitle: 'Column info and actions',
  columnName: 'Name',
  columnType: 'Type',
  columnComment: 'Comment',
  columnNullable: 'Nullable',
  columnDefault: 'Default',
  columnPrimary: 'Primary key',
  columnSource: 'Source table',
  yes: 'Yes',
  no: 'No',
  copyColumnName: 'Copy column name',
  copyColumnValues: 'Copy column values',
  sortAsc: 'Sort ascending',
  sortDesc: 'Sort descending',
  sortClear: 'Clear sort',
  filterColumn: 'Filter this column',
  filterApply: 'Apply',
  filterClear: 'Clear filter',
  hideColumn: 'Hide this column',
  showAllColumns: 'Show all columns',
  tableDetails: 'Structure / DDL',
  tableStructure: 'Structure',
  tableDdl: 'DDL',
  metadataLoading: 'Loading table details…',
  metadataFailed: 'Could not read table details',
  metadataHostUnavailable: 'The running DSH Web process has not loaded the table details endpoint. Restart DSH Web, refresh, and run the query again.',
  noTableColumns: 'No columns returned',
  noTableDdl: 'This connection does not support reading DDL',
  partialTableDdl: 'DBX truncated this DDL at its response limit',
  showDateTime: 'To date',
  showTimestamp: 'Raw value',
  resetView: 'Reset view',
  filterSummary: 'Filtered {shown}/{total} rows',
  hiddenSummary: '{count} columns hidden',
  resizeHint: 'Drag to resize, double-click to fit',
  emptyComment: '(no comment)',
  copyColumnComment: 'Copy comment',
  catalogFailed: 'Column info unavailable ({reason}) — types and comments are hidden',
  catalogStale: 'Column info unavailable: the Host half predates this feature — restart DSH',
  edit: 'Edit',
  showOriginal: 'Original',
  editing: 'editing',
  modified: 'edited',
  revert: 'Revert',
  editHint: 'Edit this SQL and run it; the reply itself is never changed',
  originalHint: 'Back to the original; the draft is kept for the next edit',
  revertHint: 'Discard the edits and restore the SQL from the reply',
  editorLabel: 'SQL editor',
  completionNeedsDatabase: 'No default database. Use the run toolbar to select one, or use database.table to complete column names.',
  editorHint: '⌘/Ctrl+Enter run · Alt+/ complete · Esc original',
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
