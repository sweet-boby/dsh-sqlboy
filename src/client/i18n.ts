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
  | 'refreshConnections' | 'reconnecting' | 'connectionFailed' | 'databaseLoadFailed' | 'retry'
  | 'rowLimit' | 'openInDbx' | 'openTableInDbx' | 'openedInDbx' | 'openInDbxFailed'
  | 'quickSearchPlaceholder' | 'addFilter' | 'clearFilters' | 'matchAll' | 'matchAny'
  | 'filterOperator' | 'filterValue' | 'filterValueTo'
  | 'opContains' | 'opNotContains' | 'opEq' | 'opNeq' | 'opStartsWith' | 'opEndsWith'
  | 'opGt' | 'opGte' | 'opLt' | 'opLte' | 'opBetween' | 'opIn' | 'opIsNull' | 'opNotNull' | 'opRegex'
  | 'distinctValues' | 'selectAll' | 'selectNone' | 'searchValues' | 'noValues' | 'filterBarLabel'
  | 'columnsPicker' | 'searchColumns' | 'invertSelection' | 'pinColumn' | 'unpinColumn'
  | 'sortMultiHint' | 'openColumnMenu'
  | 'filterEqualCell' | 'filterNotEqualCell' | 'filterIsNull' | 'filterIsNotNull'
  | 'copyCell' | 'copySqlLiteral' | 'copyColumnIn' | 'copyRowJson' | 'copyRowInsert'
  | 'inspectCell' | 'recordView' | 'prevRow' | 'nextRow' | 'searchFields' | 'rowOfTotal'
  | 'exportLabel' | 'exportCsv' | 'exportJson' | 'exportInsert'
  | 'statsCount' | 'statsNonNull' | 'statsSum' | 'statsAvg' | 'statsMin' | 'statsMax'
  | 'serverFilter' | 'serverFilterHint' | 'serverFilterActive' | 'serverFilterReset'
  | 'prevPage' | 'nextPage' | 'pageInfo'
  | 'filterBuilder' | 'filterBuilderTitle' | 'addCondition' | 'resetConditions' | 'clearAll' | 'clear'
  | 'localValueFilters' | 'valueColumnLabel' | 'countColumnLabel' | 'searchValueOrCount'
  | 'duplicatesOnly' | 'uniqueOnly' | 'selectedCount' | 'emptyStringLabel'
  | 'valueFilterAction' | 'addConditionAction' | 'clearColumnFilter'
  | 'toggleRule' | 'removeCondition' | 'andLogic' | 'orLogic' | 'filterLogicHint' | 'openValueFilter'
  | 'filterContainsCell' | 'filterNotContainsCell' | 'filterGtCell' | 'filterLtCell'
  | 'slsProject' | 'slsLogstore' | 'selectLogstore' | 'searchLogstores' | 'noMatchingLogstores' | 'loadingLogstores'
  | 'slsTimeRange' | 'timeLast15m' | 'timeLast1h' | 'timeLast6h' | 'timeLast24h' | 'timeLast3d' | 'timeLast7d'
  | 'timeToday' | 'timeYesterday' | 'timeCustom' | 'timeCustomPlaceholder'
  | 'slsModeSql' | 'slsModeSpl' | 'slsModeSearch' | 'needsLogstore' | 'slsIndexRequired' | 'slsCliUnavailable'
  | 'categoryAll' | 'categoryDatabases' | 'categorySls' | 'categoryDms' | 'clearSearch'
  | 'envProd' | 'dmsProdReadOnly' | 'dmsReadOnly' | 'authRequired' | 'permissionDenied' | 'needsDmsDatabase'
  | 'submitChangeOrder' | 'orderDialogTitle' | 'orderTargetDb' | 'orderSql' | 'orderMultiStatementHint'
  | 'orderRollbackSql' | 'orderShowRollback' | 'orderHideRollback' | 'orderClassify' | 'orderExecMode'
  | 'orderComment' | 'orderCommentPlaceholder' | 'orderEstimateRows' | 'orderEstimateHint'
  | 'orderRelatedUsers' | 'orderUserSearchPlaceholder' | 'orderUserNoMatches' | 'orderUserRecent'
  | 'orderLoadingMeta' | 'orderCreating' | 'createOrderAndPrecheck'
  | 'orderPrecheckTitle' | 'orderPrecheckPolling' | 'orderPrecheckPassed' | 'orderPrecheckFailed'
  | 'orderRowMismatch' | 'syncAffectRows' | 'orderModifySql' | 'orderRetryPrecheck'
  | 'orderCloseDraft' | 'orderCloseConfirm' | 'orderCloseYes' | 'orderCloseNo'
  | 'orderApprovalSummary' | 'orderSummaryDbs' | 'orderSummarySqls' | 'orderSummaryRows'
  | 'confirmSubmitApproval' | 'orderSubmitting' | 'orderSubmittedTitle' | 'orderClosedTitle'
  | 'orderIdLabel' | 'openInDms' | 'refreshOrderStatus' | 'reopenOrder'
  | 'orderStatusNew' | 'orderStatusApproving' | 'orderStatusClosed' | 'orderStatusFailed' | 'orderStatusSuccess'
  | 'orderCheckPass' | 'orderCheckFail' | 'orderCheckWarn' | 'orderCheckRunning' | 'orderCheckUnknown'
  | 'orderActionFailed' | 'orderSqlTooLarge'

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
  refreshConnections: '刷新连接',
  reconnecting: '正在重连…',
  connectionFailed: '连接 DBX 失败',
  databaseLoadFailed: '加载数据库列表失败',
  retry: '重试',
  rowLimit: '行数上限',
  openInDbx: '在 DBX 中打开',
  openTableInDbx: '在 DBX 中打开表',
  openedInDbx: '已在 DBX 中打开',
  openInDbxFailed: '无法在 DBX 中打开（请确认 DBX 桌面端正在运行）',
  quickSearchPlaceholder: '搜索结果… (⌘/Ctrl+F)',
  addFilter: '+ 筛选',
  clearFilters: '清空筛选',
  matchAll: '满足全部 (AND)',
  matchAny: '满足任一 (OR)',
  filterOperator: '条件',
  filterValue: '筛选值',
  filterValueTo: '结束值',
  opContains: '包含',
  opNotContains: '不包含',
  opEq: '等于 (=)',
  opNeq: '不等于 (!=)',
  opStartsWith: '开头为',
  opEndsWith: '结尾为',
  opGt: '大于 (>)',
  opGte: '大于等于 (>=)',
  opLt: '小于 (<)',
  opLte: '小于等于 (<=)',
  opBetween: '介于',
  opIn: '属于 (逗号分隔)',
  opIsNull: '为空 (IS NULL)',
  opNotNull: '非空 (IS NOT NULL)',
  opRegex: '正则匹配',
  distinctValues: '枚举值筛选',
  selectAll: '全选',
  selectNone: '反选/清空',
  searchValues: '搜索枚举值…',
  noValues: '无匹配值',
  filterBarLabel: '结果筛选栏',
  columnsPicker: '列',
  searchColumns: '搜索列名…',
  invertSelection: '反选',
  pinColumn: '固定到左侧',
  unpinColumn: '取消固定',
  sortMultiHint: '点击排序，Shift+点击多列排序',
  openColumnMenu: '列筛选与信息',
  filterEqualCell: '筛选 = 此值',
  filterNotEqualCell: '筛选 != 此值',
  filterIsNull: '筛选为空 (IS NULL)',
  filterIsNotNull: '筛选非空 (IS NOT NULL)',
  copyCell: '复制单元格',
  copySqlLiteral: '复制为 SQL 字面量',
  copyColumnIn: '复制列为 IN (...)',
  copyRowJson: '复制整行为 JSON',
  copyRowInsert: '复制整行为 INSERT',
  inspectCell: '查看完整内容',
  recordView: '纵向记录视图',
  prevRow: '上一行',
  nextRow: '下一行',
  searchFields: '搜索字段…',
  rowOfTotal: '第 {current} / {total} 行',
  exportLabel: '导出',
  exportCsv: '导出 CSV',
  exportJson: '导出 JSON',
  exportInsert: '导出 SQL INSERT',
  statsCount: '选中',
  statsNonNull: '非空',
  statsSum: '求和',
  statsAvg: '均值',
  statsMin: '最小',
  statsMax: '最大',
  serverFilter: '服务端筛选/排序',
  serverFilterHint: '结果已截断，点此将当前筛选和排序下推到数据库重新查询全表',
  serverFilterActive: '已应用服务端下推查询',
  serverFilterReset: '还原原查询',
  prevPage: '上一页',
  nextPage: '下一页',
  pageInfo: '第 {page} 页',
  filterBuilder: '筛选',
  filterBuilderTitle: '条件筛选',
  addCondition: '+ 添加条件',
  resetConditions: '重置',
  clearAll: '清除全部',
  clear: '清除',
  localValueFilters: '列值筛选',
  valueColumnLabel: '值',
  countColumnLabel: '数量',
  searchValueOrCount: '搜索值或数量 (如 >1, =1)…',
  duplicatesOnly: '仅显示重复值 (>1)',
  uniqueOnly: '仅显示唯一值 (=1)',
  selectedCount: '已选 {selected}/{total}',
  emptyStringLabel: '(空字符串)',
  valueFilterAction: '按值筛选…',
  addConditionAction: '添加条件筛选…',
  clearColumnFilter: '清除此列筛选',
  toggleRule: '启用或停用此条件',
  removeCondition: '删除条件',
  andLogic: 'AND',
  orLogic: 'OR',
  filterLogicHint: '条件组合方式',
  openValueFilter: '按列值筛选',
  filterContainsCell: '筛选包含此值',
  filterNotContainsCell: '筛选不包含此值',
  filterGtCell: '筛选 > 此值',
  filterLtCell: '筛选 < 此值',
  slsProject: 'SLS 项目',
  slsLogstore: 'Logstore',
  selectLogstore: '选择 Logstore',
  searchLogstores: '搜索 Logstore',
  noMatchingLogstores: '没有匹配的 Logstore',
  loadingLogstores: '正在加载 Logstore…',
  slsTimeRange: '时间范围',
  timeLast15m: '最近 15 分钟',
  timeLast1h: '最近 1 小时',
  timeLast6h: '最近 6 小时',
  timeLast24h: '最近 24 小时',
  timeLast3d: '最近 3 天',
  timeLast7d: '最近 7 天',
  timeToday: '今天',
  timeYesterday: '昨天',
  timeCustom: '自定义…',
  timeCustomPlaceholder: '如 now-2h~now 或 2026-12-20 10:00~12:00',
  slsModeSql: 'SLS SQL · 只读',
  slsModeSpl: 'SLS SPL · 只读',
  slsModeSearch: 'SLS 检索 · 只读',
  needsLogstore: '先在运行栏选择一个 Logstore',
  slsIndexRequired: '该字段未开启 SLS 统计索引，可在控制台开启分析索引后重试',
  slsCliUnavailable: '未找到 aliyun CLI，请确认已安装并启用 sls 插件',
  categoryAll: '全部',
  categoryDatabases: '数据库',
  categorySls: '阿里云 SLS',
  categoryDms: '阿里云 DMS',
  envProd: '生产',
  dmsProdReadOnly: 'DMS 生产 · 只读',
  dmsReadOnly: 'DMS · 只读',
  authRequired: 'DMS 登录态已过期，请在浏览器中完成登录后重试',
  permissionDenied: '无 DMS 查询权限或触发安全规则拦截',
  needsDmsDatabase: '先在运行栏选择一个 DMS 数据库',
  submitChangeOrder: '提变更工单',
  orderDialogTitle: '提交 DMS 数据变更工单',
  orderTargetDb: '目标库',
  orderSql: '变更 SQL',
  orderMultiStatementHint: '支持多条分号分隔语句',
  orderRollbackSql: '回滚 SQL（可选）',
  orderShowRollback: '添加回滚 SQL',
  orderHideRollback: '收起回滚 SQL',
  orderClassify: '变更分类',
  orderExecMode: '执行方式',
  orderComment: '业务背景 / 工单说明',
  orderCommentPlaceholder: '说明本次数据变更的目的与影响范围',
  orderEstimateRows: '预计影响行数',
  orderEstimateHint: '检测到约 {count} 行，点击填充',
  orderRelatedUsers: '相关人 / 审批抄送',
  orderUserSearchPlaceholder: '搜索姓名或账号…',
  orderUserNoMatches: '未找到匹配用户',
  orderUserRecent: '最近使用',
  orderLoadingMeta: '正在加载工单选项…',
  orderCreating: '正在创建工单…',
  createOrderAndPrecheck: '创建工单并预检',
  orderPrecheckTitle: '预检结果',
  orderPrecheckPolling: '正在执行预检…',
  orderPrecheckPassed: '预检通过',
  orderPrecheckFailed: '预检未通过',
  orderRowMismatch: '预估 {estimate} 行，实际预检 {actual} 行',
  syncAffectRows: '一键同步影响行数',
  orderModifySql: '修改 SQL 重新预检',
  orderRetryPrecheck: '重新预检',
  orderCloseDraft: '关闭此草稿工单',
  orderCloseConfirm: '确定关闭该草稿工单吗？',
  orderCloseYes: '确认关闭',
  orderCloseNo: '取消',
  orderApprovalSummary: '审批提交确认',
  orderSummaryDbs: '目标库数',
  orderSummarySqls: 'SQL 条数',
  orderSummaryRows: '影响行数',
  confirmSubmitApproval: '确认提交审批',
  orderSubmitting: '正在提交…',
  orderSubmittedTitle: '工单已提交审批',
  orderClosedTitle: '工单已关闭',
  orderIdLabel: '工单号',
  openInDms: '在 DMS 中打开',
  refreshOrderStatus: '刷新状态',
  reopenOrder: '查看工单',
  orderStatusNew: '草稿',
  orderStatusApproving: '审批中',
  orderStatusClosed: '已关闭',
  orderStatusFailed: '失败',
  orderStatusSuccess: '已完成',
  orderCheckPass: '通过',
  orderCheckFail: '失败',
  orderCheckWarn: '警告',
  orderCheckRunning: '运行中',
  orderCheckUnknown: '未知',
  orderActionFailed: '操作失败',
  orderSqlTooLarge: 'SQL 超过 200KB 文本上限',
  clearSearch: '清空搜索',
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
  refreshConnections: 'Refresh connections',
  reconnecting: 'Reconnecting…',
  connectionFailed: 'Failed to reach DBX',
  databaseLoadFailed: 'Failed to load databases',
  retry: 'Retry',
  rowLimit: 'Row limit',
  openInDbx: 'Open in DBX',
  openTableInDbx: 'Open table in DBX',
  openedInDbx: 'Opened in DBX',
  openInDbxFailed: 'Could not open in DBX (make sure DBX desktop is running)',
  quickSearchPlaceholder: 'Search results… (⌘/Ctrl+F)',
  addFilter: '+ Filter',
  clearFilters: 'Clear filters',
  matchAll: 'Match all (AND)',
  matchAny: 'Match any (OR)',
  filterOperator: 'Operator',
  filterValue: 'Value',
  filterValueTo: 'End value',
  opContains: 'Contains',
  opNotContains: 'Does not contain',
  opEq: 'Equals (=)',
  opNeq: 'Not equals (!=)',
  opStartsWith: 'Starts with',
  opEndsWith: 'Ends with',
  opGt: 'Greater than (>)',
  opGte: 'Greater or equal (>=)',
  opLt: 'Less than (<)',
  opLte: 'Less or equal (<=)',
  opBetween: 'Between',
  opIn: 'In list (comma-separated)',
  opIsNull: 'Is NULL',
  opNotNull: 'Is not NULL',
  opRegex: 'Matches regex',
  distinctValues: 'Distinct values',
  selectAll: 'Select all',
  selectNone: 'Clear',
  searchValues: 'Search values…',
  noValues: 'No matching values',
  filterBarLabel: 'Result filter bar',
  columnsPicker: 'Columns',
  searchColumns: 'Search columns…',
  invertSelection: 'Invert',
  pinColumn: 'Pin left',
  unpinColumn: 'Unpin',
  sortMultiHint: 'Click to sort, Shift+click for multi-column sort',
  openColumnMenu: 'Column filter & info',
  filterEqualCell: 'Filter = value',
  filterNotEqualCell: 'Filter != value',
  filterIsNull: 'Filter IS NULL',
  filterIsNotNull: 'Filter IS NOT NULL',
  copyCell: 'Copy cell',
  copySqlLiteral: 'Copy SQL literal',
  copyColumnIn: 'Copy column IN (...)',
  copyRowJson: 'Copy row as JSON',
  copyRowInsert: 'Copy row as INSERT',
  inspectCell: 'Inspect cell',
  recordView: 'Vertical record view',
  prevRow: 'Prev row',
  nextRow: 'Next row',
  searchFields: 'Search fields…',
  rowOfTotal: 'Row {current} / {total}',
  exportLabel: 'Export',
  exportCsv: 'Export CSV',
  exportJson: 'Export JSON',
  exportInsert: 'Export SQL INSERT',
  statsCount: 'Selected',
  statsNonNull: 'Non-null',
  statsSum: 'Sum',
  statsAvg: 'Avg',
  statsMin: 'Min',
  statsMax: 'Max',
  serverFilter: 'Query DB (Server)',
  serverFilterHint: 'Result is truncated — push current filters & sorts to the database',
  serverFilterActive: 'Server pushdown active',
  serverFilterReset: 'Original query',
  prevPage: 'Prev page',
  nextPage: 'Next page',
  pageInfo: 'Page {page}',
  filterBuilder: 'Filter',
  filterBuilderTitle: 'Filter conditions',
  addCondition: '+ Add condition',
  resetConditions: 'Reset',
  clearAll: 'Clear all',
  clear: 'Clear',
  localValueFilters: 'Column value filters',
  valueColumnLabel: 'Value',
  countColumnLabel: 'Count',
  searchValueOrCount: 'Search value or count (e.g. >1, =1)…',
  duplicatesOnly: 'Duplicates only (>1)',
  uniqueOnly: 'Unique only (=1)',
  selectedCount: '{selected}/{total} selected',
  emptyStringLabel: '(empty)',
  valueFilterAction: 'Filter by values…',
  addConditionAction: 'Add filter condition…',
  clearColumnFilter: 'Clear column filter',
  toggleRule: 'Toggle condition',
  removeCondition: 'Remove condition',
  andLogic: 'AND',
  orLogic: 'OR',
  filterLogicHint: 'Condition logic',
  openValueFilter: 'Filter column values',
  filterContainsCell: 'Filter contains value',
  filterNotContainsCell: 'Filter does not contain',
  filterGtCell: 'Filter > value',
  filterLtCell: 'Filter < value',
  slsProject: 'SLS Project',
  slsLogstore: 'Logstore',
  selectLogstore: 'Select Logstore',
  searchLogstores: 'Search Logstores',
  noMatchingLogstores: 'No matching Logstores',
  loadingLogstores: 'Loading Logstores…',
  slsTimeRange: 'Time range',
  timeLast15m: 'Last 15m',
  timeLast1h: 'Last 1h',
  timeLast6h: 'Last 6h',
  timeLast24h: 'Last 24h',
  timeLast3d: 'Last 3d',
  timeLast7d: 'Last 7d',
  timeToday: 'Today',
  timeYesterday: 'Yesterday',
  timeCustom: 'Custom…',
  timeCustomPlaceholder: 'e.g. now-2h~now or 2026-12-20 10:00~12:00',
  slsModeSql: 'SLS SQL · read-only',
  slsModeSpl: 'SLS SPL · read-only',
  slsModeSearch: 'SLS Search · read-only',
  needsLogstore: 'Select a Logstore in the run toolbar first',
  slsIndexRequired: 'This field is not indexed for SLS analytics — enable its index attribute and retry',
  slsCliUnavailable: 'aliyun CLI not found — install it and enable the sls plugin',
  categoryAll: 'All',
  categoryDatabases: 'Databases',
  categorySls: 'Aliyun SLS',
  categoryDms: 'Aliyun DMS',
  envProd: 'PROD',
  dmsProdReadOnly: 'DMS PROD · read-only',
  dmsReadOnly: 'DMS · read-only',
  authRequired: 'DMS login expired — sign in in your browser and retry',
  permissionDenied: 'DMS permission denied or blocked by security policy',
  needsDmsDatabase: 'Select a DMS database in the run toolbar first',
  submitChangeOrder: 'Change order',
  orderDialogTitle: 'Submit DMS data change order',
  orderTargetDb: 'Target database',
  orderSql: 'Change SQL',
  orderMultiStatementHint: 'Supports multiple semicolon-separated statements',
  orderRollbackSql: 'Rollback SQL (optional)',
  orderShowRollback: 'Add rollback SQL',
  orderHideRollback: 'Hide rollback SQL',
  orderClassify: 'Category',
  orderExecMode: 'Execution mode',
  orderComment: 'Reason / description',
  orderCommentPlaceholder: 'Explain the purpose and impact of this data change',
  orderEstimateRows: 'Estimated affected rows',
  orderEstimateHint: 'Detected ~{count} rows — click to apply',
  orderRelatedUsers: 'Related users',
  orderUserSearchPlaceholder: 'Search by name or account…',
  orderUserNoMatches: 'No matching users',
  orderUserRecent: 'Recent',
  orderLoadingMeta: 'Loading order options…',
  orderCreating: 'Creating order…',
  createOrderAndPrecheck: 'Create & precheck',
  orderPrecheckTitle: 'Precheck results',
  orderPrecheckPolling: 'Running precheck…',
  orderPrecheckPassed: 'Precheck passed',
  orderPrecheckFailed: 'Precheck failed',
  orderRowMismatch: 'Estimated {estimate} rows, precheck found {actual} rows',
  syncAffectRows: 'Sync affected rows',
  orderModifySql: 'Edit SQL & retry precheck',
  orderRetryPrecheck: 'Retry precheck',
  orderCloseDraft: 'Close draft order',
  orderCloseConfirm: 'Close this draft order?',
  orderCloseYes: 'Confirm close',
  orderCloseNo: 'Cancel',
  orderApprovalSummary: 'Approval summary',
  orderSummaryDbs: 'Databases',
  orderSummarySqls: 'Statements',
  orderSummaryRows: 'Affected rows',
  confirmSubmitApproval: 'Submit for approval',
  orderSubmitting: 'Submitting…',
  orderSubmittedTitle: 'Order submitted for approval',
  orderClosedTitle: 'Order closed',
  orderIdLabel: 'Order ID',
  openInDms: 'Open in DMS',
  refreshOrderStatus: 'Refresh status',
  reopenOrder: 'View order',
  orderStatusNew: 'Draft',
  orderStatusApproving: 'Approving',
  orderStatusClosed: 'Closed',
  orderStatusFailed: 'Failed',
  orderStatusSuccess: 'Success',
  orderCheckPass: 'PASS',
  orderCheckFail: 'FAIL',
  orderCheckWarn: 'WARN',
  orderCheckRunning: 'RUNNING',
  orderCheckUnknown: 'UNKNOWN',
  orderActionFailed: 'Action failed',
  orderSqlTooLarge: 'SQL exceeds 200KB text limit',
  clearSearch: 'Clear search',
}

/** Failure-code copy for codes the card itself maps to a sentence. */
const FAILURE_KEYS: Record<string, CopyKey> = {
  'empty-sql': 'emptySql',
  'read-only-blocked': 'readOnlyBlocked',
  'too-many-statements': 'tooManyStatements',
  'tool-unavailable': 'toolUnavailable',
  unauthorized: 'unauthorized',
  'auth-required': 'authRequired',
  'permission-denied': 'permissionDenied',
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

/** MySQL, SLS, and DMS codes whose remedy is on screen, next to the error itself. */
const HINTS: readonly { readonly pattern: RegExp; readonly key: CopyKey }[] = [
  { pattern: /ERROR 1046.*No database selected/iu, key: 'needsDatabase' },
  { pattern: /ERROR 1146.*doesn't exist/iu, key: 'unknownTable' },
  { pattern: /SLS logstore is required/iu, key: 'needsLogstore' },
  { pattern: /cannot be resolved.*index attribute|not enabled analytics/iu, key: 'slsIndexRequired' },
  { pattern: /DMS database is required/iu, key: 'needsDmsDatabase' },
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
