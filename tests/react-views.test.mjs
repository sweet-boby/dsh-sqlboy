import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { dictionaryFor } from '../lib/client/i18n.js'
import { CardView } from '../lib/client/card-view.js'
import { OrderDialogContent } from '../lib/client/order-dialog.js'
import { ResultToolbar } from '../lib/client/result-view.js'

const copy = dictionaryFor('en')
const noop = () => {}
function render(state, extra = {}) {
  return renderToStaticMarkup(createElement(ResultToolbar, {
    copy, state, title: state === 'busy' ? copy.running : '8 rows', summary: '',
    view: 'table', info: true, hasCatalog: true, canReset: true, copyState: 'idle',
    onView: noop, onInfo: noop, onReset: noop, onCopy: noop, ...extra,
  }))
}

test('the editor keeps run controls in its header, with a fallback for original blocks without a header', () => {
  for (const open of [false, true]) {
    const html = renderToStaticMarkup(createElement(CardView, {
      copy, open, modified: false, label: 'sql', connection: '', database: '', targets: [], databases: [],
      chip: 'SELECT · read-only', editorHost: noop, modeButton: noop, resultHost: noop,
    }))
    assert.equal((html.match(/class="dsb-bar"/g) ?? []).length, 1)
    const bar = html.indexOf('class="dsb-bar"')
    assert.equal(bar < html.indexOf('class="dsb-editor-cm"'), open)
    assert.match(html, /<div><\/div>$/)
    assert.match(html, /<button[^>]*aria-label="Connection: No connections"/)
    assert.match(html, /<button[^>]*aria-label="Database: Connection default"/)
    assert.match(html, open ? />Original<\/button>/ : />Edit<\/button>/)
    assert.doesNotMatch(html, open ? />Edit<\/button>/ : />Original<\/button>/)
  }
})

test('a modified draft exposes the restore action and makes the run scope explicit', () => {
  const html = renderToStaticMarkup(createElement(CardView, {
    copy, open: true, modified: true, selected: true, label: 'sql', connection: 'local', database: 'analytics',
    targets: [{ id: 'local', name: 'Local', host: 'db.example.test', port: 3306 }], databases: ['analytics'],
    chip: 'SELECT · read-only', editorHost: noop, modeButton: noop, resultHost: noop,
  }))
  assert.ok(html.includes(`>${copy.modified}</span>`))
  assert.ok(html.includes(`>${copy.revert}</button>`))
  assert.ok(html.includes(`>${copy.runSelection}</button>`))
  assert.ok(html.includes(`aria-label="${copy.database}: analytics"`))
  assert.match(html, /<button[^>]*aria-haspopup="dialog"[^>]*aria-label="Connection: Local"/)
  assert.match(html, /<button[^>]*aria-haspopup="dialog"[^>]*aria-label="Database: analytics"/)
  assert.match(html, /role="combobox"[^>]*aria-label="Search by name or host"/)
  assert.match(html, /role="option" aria-selected="true"[^>]*title="Local · db\.example\.test:3306"/)
})

test('an ambiguous selection disables execution but does not disable cancelling a running query', () => {
  for (const busy of [false, true]) {
    const html = renderToStaticMarkup(createElement(CardView, {
      copy, busy, selectionBlocked: true, connection: 'local', database: '', targets: [], databases: [],
      chip: copy.ambiguousSelection, editorHost: noop, modeButton: noop, resultHost: noop,
    }))
    const button = html.match(/<button[^>]*class="dsb-run"[^>]*>/)?.[0]
    assert.ok(button)
    assert.equal(button.includes('disabled'), !busy)
    assert.ok(html.includes(copy.ambiguousSelection))
  }
})

test('an in-flight result announces progress without actions for the previous result', () => {
  const html = render('busy')
  assert.match(html, /role="status"[^>]*>.*Running/)
  assert.doesNotMatch(html, /<button|<select/)
})

test('table inspection is offered only on a successful result with recognized tables', () => {
  const tableTarget = { connectionId: 'local', database: 'analytics', tables: ['events', 'report.users'] }
  const html = render('ok', { tableTarget })
  assert.match(html, /<button[^>]*aria-haspopup="dialog"[^>]*>Structure \/ DDL<\/button>/)
  assert.match(html, /<option value="report.users">report.users<\/option>/)
  assert.doesNotMatch(render('busy', { tableTarget }), /Structure \/ DDL/)
  assert.doesNotMatch(render('ok', { tableTarget: { ...tableTarget, tables: [] } }), /Structure \/ DDL/)
})

test('the selected result view and copy failures are exposed alongside result actions', () => {
  const html = render('ok', { view: 'json', summary: 'took 34 ms', copyState: 'failed' })
  assert.match(html, /8 rows/)
  assert.match(html, /took 34 ms/)
  assert.match(html, /data-view="json" aria-pressed="true"/)
  assert.match(html, /aria-label="Copy format"/)
  assert.match(html, /Could not write to clipboard/)
  assert.doesNotMatch(html, />Column info</)
})

test('card view renders inline connection errors with retry, row limit selector, and open-in-dbx action', () => {
  const html = renderToStaticMarkup(createElement(CardView, {
    copy, open: false, modified: false, label: 'sql', connection: 'local', database: 'analytics',
    targets: [{ id: 'local', name: 'Local', host: 'db.example.test', port: 3306 }], databases: ['analytics'],
    connectionError: { headline: 'DBX MCP disconnected', detail: 'EPIPE' },
    maxRows: 500, rowLimitOptions: [100, 500, 1000],
    chip: 'SELECT · read-only', editorHost: noop, modeButton: noop, resultHost: noop,
    onRefreshConnections: noop, onMaxRows: noop, onOpenInDbx: noop,
  }))
  assert.match(html, /role="alert"[^>]*>.*DBX MCP disconnected/)
  assert.match(html, /aria-label="Row limit"/)
  assert.match(html, /<option value="500" selected="">/)
  assert.ok(html.includes(`>${copy.openInDbx}</button>`))
})

test('result toolbar exposes columns picker count and file export formats when callbacks are provided', () => {
  const html = render('ok', {
    totalColumns: 8,
    hiddenColumns: 3,
    onOpenColumns: noop,
    onExport: noop,
  })
  assert.ok(html.includes(`${copy.columnsPicker} 5/8`))
  assert.match(html, /aria-label="Export"/)
  assert.match(html, /<option value="csv">/)
  assert.match(html, /<option value="json">/)
  assert.match(html, /<option value="insert">/)
})

test('card view renders SLS logstore picker, time range selector, and hides open-in-dbx', () => {
  const html = renderToStaticMarkup(createElement(CardView, {
    copy, open: false, modified: false, label: 'sls', isSls: true,
    connection: 'sls:cn-beijing:proj-a', database: 'app-logs',
    targets: [
      { id: 'mysql-1', name: 'Test DB', type: 'mysql', host: 'db.example.test', port: '3306', database: null },
      { id: 'sls:cn-beijing:proj-a', name: 'proj-a', type: 'sls', host: 'cn-beijing', port: null, database: null, description: 'prod logs' },
    ],
    databases: ['app-logs', 'nginx-ingress'],
    timeRange: 'last_1h',
    chip: 'SLS SQL · read-only', editorHost: noop, modeButton: noop, resultHost: noop,
    onTimeRange: noop, onOpenInDbx: noop,
  }))
  assert.match(html, /aria-label="Logstore: app-logs"/)
  assert.match(html, /aria-label="Time range"/)
  assert.match(html, /<option value="last_1h" selected="">/)
  assert.match(html, /title="proj-a · prod logs"/)
  assert.match(html, /role="tab"[^>]*>.*Databases.*1/)
  assert.match(html, /role="tab"[^>]*>.*Aliyun SLS.*1/)
  assert.match(html, /class="dsb-db-badge" data-tone="db">MySQL<\/span>/)
  assert.match(html, /class="dsb-db-badge" data-tone="sls">cn-beijing<\/span>/)
  assert.doesNotMatch(html, /Open in DBX/)
})

test('card view renders DMS PROD read-only chip, env badge, no blank default DB, disables Run without DB, and hides open-in-dbx', () => {
  const targets = [
    { id: 'mysql-1', name: 'Test DB', type: 'mysql', host: 'db.example.test', port: '3306', database: null },
    { id: 'dms:1001:adb_mysql', name: 'orders-prod', type: 'adb_mysql', host: 'dms-prod.example.test', port: '3306', database: null, source: 'dms', env: 'product' },
    { id: 'sls:cn-beijing:proj-a', name: 'proj-a', type: 'sls', host: 'cn-beijing', port: null, database: null },
  ]
  const htmlNoDb = renderToStaticMarkup(createElement(CardView, {
    copy, open: false, modified: false, label: 'sql', isDms: true,
    connection: 'dms:1001:adb_mysql', database: '',
    targets, databases: ['orders', 'billing'],
    chip: copy.dmsProdReadOnly, editorHost: noop, modeButton: noop, resultHost: noop,
    onOpenInDbx: noop,
  }))
  const runButton = htmlNoDb.match(/<button[^>]*class="dsb-run"[^>]*>/)?.[0]
  assert.ok(runButton)
  assert.ok(runButton.includes('disabled'))
  assert.match(htmlNoDb, /class="dsb-db-env-badge">PROD<\/span>/)
  assert.match(htmlNoDb, /class="dsb-db-badge" data-tone="dms">ADB<\/span>/)
  assert.match(htmlNoDb, /data-tone="warn"[^>]*data-env="prod"[^>]*>DMS PROD · read-only<\/span>/)
  assert.doesNotMatch(htmlNoDb, /Connection default/)
  assert.doesNotMatch(htmlNoDb, /Open in DBX/)

  const htmlWithDb = renderToStaticMarkup(createElement(CardView, {
    copy, open: false, modified: false, label: 'sql', isDms: true,
    connection: 'dms:1001:adb_mysql', database: 'orders',
    targets, databases: ['orders', 'billing'],
    chip: copy.dmsProdReadOnly, editorHost: noop, modeButton: noop, resultHost: noop,
    onOpenInDbx: noop,
  }))
  const enabledRun = htmlWithDb.match(/<button[^>]*class="dsb-run"[^>]*>/)?.[0]
  assert.ok(enabledRun)
  assert.equal(enabledRun.includes('disabled'), false)
  assert.match(htmlWithDb, /aria-label="Database: orders"/)
  assert.match(htmlWithDb, /role="tab"[^>]*>.*Databases.*1/)
  assert.match(htmlWithDb, /role="tab"[^>]*>.*Aliyun DMS.*1/)
  assert.match(htmlWithDb, /role="tab"[^>]*>.*Aliyun SLS.*1/)
})

test('card view keeps DBX runnable when dmsAuthRequired is true and surfaces DMS tab with refresh notice', () => {
  const html = renderToStaticMarkup(createElement(CardView, {
    copy, open: false, modified: false, label: 'sql',
    connection: 'mysql-1', database: 'analytics', dmsAuthRequired: true,
    targets: [{ id: 'mysql-1', name: 'Test DB', type: 'mysql', host: 'db.example.test', port: '3306', database: null }],
    databases: ['analytics'],
    chip: 'SELECT · read-only', editorHost: noop, modeButton: noop, resultHost: noop,
    onRefreshConnections: noop,
  }))
  const runButton = html.match(/<button[^>]*class="dsb-run"[^>]*>/)?.[0]
  assert.ok(runButton)
  assert.equal(runButton.includes('disabled'), false)
  assert.match(html, /role="tab"[^>]*>.*Databases.*1/)
  assert.match(html, /role="tab"[^>]*>.*Aliyun DMS.*data-warn="true">!</)
  assert.match(html, /class="dsb-picker-notice"[^>]*>.*DMS login expired/)
  assert.match(html, /class="dsb-action dsb-picker-notice-btn"[^>]*>Refresh connections<\/button>/)

  const emptyTargetsHtml = renderToStaticMarkup(createElement(CardView, {
    copy, open: false, modified: false, label: 'sql',
    connection: '', database: '', dmsAuthRequired: true,
    targets: [], databases: [],
    chip: 'SELECT · read-only', editorHost: noop, modeButton: noop, resultHost: noop,
    onRefreshConnections: noop,
  }))
  const trigger = emptyTargetsHtml.match(/<button[^>]*class="dsb-select dsb-db-trigger"[^>]*>/)?.[0]
  assert.ok(trigger)
  assert.equal(trigger.includes('disabled'), false)
})

test('card view exposes DMS change order button only when canCreateOrder is true and renders inline order status bar', () => {
  const sampleOrder = {
    orderId: 9001,
    statusCode: 'new',
    statusDesc: 'Draft',
    workflowStatusDesc: null,
    comment: 'fix data',
    committer: 'tester',
    gmtCreate: '2026-12-31 10:00:00',
    taskId: 11,
    actualAffectRows: 2,
    estimateAffectRows: 2,
    execMode: 'COMMITOR',
    detailUrl: 'https://dms.aliyun.com/order/page/DATA_CORRECT/detail/9001',
    checks: [],
    precheckFinished: true,
    precheckPassed: true,
    canSubmitApproval: true,
  }
  const hiddenHtml = renderToStaticMarkup(createElement(CardView, {
    copy, open: false, modified: false, label: 'sql', isDms: true, canCreateOrder: false,
    connection: 'dms:1001:mysql', database: 'orders',
    targets: [{ id: 'dms:1001:mysql', name: 'orders-prod', type: 'mysql', host: 'dms-prod.example.test', port: '3306', database: null, source: 'dms', env: 'product' }],
    databases: ['orders'], chip: copy.dmsProdReadOnly,
    editorHost: noop, modeButton: noop, resultHost: noop, onOpenOrder: noop,
  }))
  assert.doesNotMatch(hiddenHtml, /class="dsb-action dsb-order-btn"/)

  const shownHtml = renderToStaticMarkup(createElement(CardView, {
    copy, open: false, modified: false, label: 'sql', isDms: true, canCreateOrder: true,
    activeOrder: sampleOrder,
    connection: 'dms:1001:mysql', database: 'orders',
    targets: [{ id: 'dms:1001:mysql', name: 'orders-prod', type: 'mysql', host: 'dms-prod.example.test', port: '3306', database: null, source: 'dms', env: 'product' }],
    databases: ['orders'], chip: copy.dmsProdReadOnly,
    editorHost: noop, modeButton: noop, resultHost: noop,
    onOpenOrder: noop, onRefreshOrder: noop,
  }))
  assert.match(shownHtml, /class="dsb-action dsb-order-btn"[^>]*>Change order<\/button>/)
  assert.match(shownHtml, /class="dsb-order-bar"/)
  assert.match(shownHtml, /#9001/)
  assert.match(shownHtml, /https:\/\/dms\.aliyun\.com\/order\/page\/DATA_CORRECT\/detail\/9001/)
  assert.match(shownHtml, /Refresh status/)
  assert.match(shownHtml, /View order/)
})

test('OrderDialogContent renders form, precheck with row mismatch & approval summary, and submitted phases', () => {
  const baseProps = {
    copy,
    connectionName: 'orders-prod',
    database: 'orders',
    isProd: true,
    sql: "INSERT INTO items (name) VALUES ('a'), ('b');",
    rollbackSql: '',
    showRollback: false,
    classify: 'DATA_FIX',
    execMode: 'COMMITOR',
    comment: 'seed rows',
    estimateRows: '1',
    metadata: {
      classifyList: [{ key: 'DATA_FIX', value: 'Data Fix' }],
      execModeList: [{ key: 'COMMITOR', value: 'Run by submitter' }],
    },
    loadingMeta: false,
    userQuery: '',
    userResults: [],
    recentUsers: [{ id: 7, nickName: 'Alice', loginName: 'alice' }],
    selectedUsers: [{ id: 8, nickName: 'Bob', loginName: 'bob' }],
    searchingUsers: false,
    order: null,
    confirmInfo: null,
    editingSql: false,
    revisedSql: '',
    confirmingClose: false,
    busyAction: null,
    error: null,
    copiedOrderId: false,
    canCreate: true,
    onSqlChange: noop, onRollbackSqlChange: noop, onToggleRollback: noop,
    onClassifyChange: noop, onExecModeChange: noop, onCommentChange: noop,
    onEstimateRowsChange: noop, onUserQueryChange: noop, onAddUser: noop,
    onRemoveUser: noop, onCreate: noop, onRefresh: noop, onSyncRows: noop,
    onToggleEditSql: noop, onRevisedSqlChange: noop, onSubmitRevisedSql: noop,
    onToggleConfirmClose: noop, onConfirmClose: noop, onSubmitApproval: noop,
    onCopyOrderId: noop, onClose: noop,
  }

  const formHtml = renderToStaticMarkup(createElement(OrderDialogContent, { ...baseProps, phase: 'form' }))
  assert.match(formHtml, /role="dialog"/)
  assert.match(formHtml, /class="dsb-db-env-badge">PROD<\/span>/)
  assert.match(formHtml, /Detected ~2 rows/)
  assert.match(formHtml, /Data Fix/)
  assert.match(formHtml, /Alice/)
  assert.match(formHtml, /Bob/)
  assert.match(formHtml, /Create &amp; precheck/)

  const precheckOrder = {
    orderId: 9002,
    statusCode: 'new',
    statusDesc: 'Draft',
    workflowStatusDesc: null,
    comment: 'seed rows',
    committer: 'tester',
    gmtCreate: '2026-12-31 10:00:00',
    taskId: 12,
    actualAffectRows: 5,
    estimateAffectRows: 1,
    execMode: 'COMMITOR',
    detailUrl: 'https://dms.aliyun.com/order/page/DATA_CORRECT/detail/9002',
    checks: [
      { step: 'SQL_REVIEW', label: 'SQL review', status: 'PASS', message: 'ok' },
      { step: 'ROWS', label: 'Row check', status: 'WARN', message: 'diff' },
    ],
    precheckFinished: true,
    precheckPassed: true,
    canSubmitApproval: true,
  }
  const precheckHtml = renderToStaticMarkup(createElement(OrderDialogContent, {
    ...baseProps,
    phase: 'precheck',
    order: precheckOrder,
    confirmInfo: { dbNum: 1, sqlNum: 2, sqlNumOfSuccess: 2, totalAffectRows: 5, estimateAffectRows: 5, ignoreAffectRows: false },
  }))
  assert.match(precheckHtml, /#9002/)
  assert.match(precheckHtml, /Precheck passed/)
  assert.match(precheckHtml, /Estimated 1 rows, precheck found 5 rows/)
  assert.match(precheckHtml, /Sync affected rows/)
  assert.match(precheckHtml, /Approval summary/)
  assert.match(precheckHtml, /Submit for approval/)
  assert.match(precheckHtml, /Close draft order/)

  const submittedHtml = renderToStaticMarkup(createElement(OrderDialogContent, {
    ...baseProps,
    phase: 'submitted',
    order: { ...precheckOrder, statusCode: 'toaudit', statusDesc: 'Approving', workflowStatusDesc: 'Pending DBA', canSubmitApproval: false },
  }))
  assert.match(submittedHtml, /Order submitted for approval/)
  assert.match(submittedHtml, /Pending DBA/)
  assert.match(submittedHtml, /Open in DMS/)
})
