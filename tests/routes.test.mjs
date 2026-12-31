import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { test } from 'node:test'
import { GatewayError } from '../lib/application/ports.js'
import { registerRoutes } from '../lib/infrastructure/http/routes.js'
import {
  COLUMNS_PATH, CONFIG_PATH, CONNECTIONS_PATH, DATABASES_PATH,
  DMS_ORDER_CLOSE_PATH, DMS_ORDER_CONFIRM_INFO_PATH, DMS_ORDER_CREATE_PATH, DMS_ORDER_DETAIL_PATH,
  DMS_ORDER_LIST_PATH, DMS_ORDER_META_PATH, DMS_ORDER_MODIFY_ROWS_PATH, DMS_ORDER_MODIFY_SQL_PATH,
  DMS_ORDER_SUBMIT_PATH, DMS_ORDER_USERS_PATH, EXECUTE_PATH, HEALTH_PATH, OPEN_IN_DBX_PATH,
  OPEN_TABLE_IN_DBX_PATH, SCHEMA_PATH, TABLE_DETAILS_PATH, TOKEN_HEADER,
} from '../lib/wire.js'

const CONFIG = {
  token: 'tok',
  serverName: 'dbx',
  readOnly: true,
  maxRows: 100,
  maxRowsCeiling: 1000,
  maxStatements: 1,
  columnMetadata: true,
  defaultConnectionId: null,
  defaultDatabase: null,
}

const RESULT = {
  columns: ['id'],
  rows: [[{ text: '1', isNull: false }]],
  rowCount: 1,
  affectedRows: null,
  truncated: false,
  ragged: false,
  truncatedCells: 0,
  messages: [],
  elapsedMs: 4,
}

/** Boot the route table on a real HTTP server so the request lifecycle is real. */
async function boot(overrides = {}) {
  const handlers = new Map()
  const server = {
    register(route) {
      handlers.set(route.path, route.handler)
      return () => { handlers.delete(route.path) }
    },
  }
  const seen = []
  const executeSql = overrides.executeSql ?? {
    async run(command, signal) {
      seen.push({ command, signal })
      return { ok: true, result: RESULT }
    },
  }
  const listTargets = overrides.listTargets ?? {
    async connections() { return { ok: true, targets: [] } },
    async databases() { return { ok: true, databases: ['app_db'] } },
  }
  const describeSeen = []
  const describeColumns = overrides.describeColumns ?? {
    async run(command, signal) {
      describeSeen.push({ command, signal })
      return []
    },
  }
  const schemaSeen = []
  const describeSchema = overrides.describeSchema ?? {
    async run(command) {
      schemaSeen.push(command)
      return { tables: [{ name: 't1', kind: 'BASE TABLE', comment: '表一' }], columns: [], failures: [] }
    },
  }
  const dispose = registerRoutes({
    server, executeSql, listTargets, describeColumns, describeSchema,
    tableDetails: overrides.tableDetails, health: overrides.health, desktopHandoff: overrides.desktopHandoff,
    dmsOrders: overrides.dmsOrders,
    config: overrides.config ?? CONFIG,
  })
  const http = createServer((req, res) => {
    const path = new URL(req.url ?? '/', 'http://127.0.0.1').pathname
    const handler = handlers.get(path)
    if (handler === undefined) {
      res.writeHead(404)
      res.end()
      return
    }
    handler(req, res)
  })
  await new Promise(resolve => { http.listen(0, '127.0.0.1', resolve) })
  const { port } = http.address()
  const url = 'http://127.0.0.1:' + String(port)
  return {
    url, seen, describeSeen, schemaSeen, dispose,
    async close() {
      dispose()
      await new Promise(resolve => { http.close(resolve) })
    },
  }
}

const post = (url, body, headers = {}) => fetch(url, {
  method: 'POST',
  headers: { 'content-type': 'application/json', ...headers },
  body: typeof body === 'string' ? body : JSON.stringify(body),
})

test('config is served without the token, uncached', async () => {
  const app = await boot()
  try {
    const response = await fetch(app.url + CONFIG_PATH)
    assert.equal(response.status, 200)
    assert.equal(response.headers.get('cache-control'), 'no-store')
    assert.equal(response.headers.get('x-content-type-options'), 'nosniff')
    const body = await response.json()
    assert.equal(body.token, 'tok')
    assert.equal(body.maxStatements, 1)
  } finally {
    await app.close()
  }
})

test('HEAD on config answers headers and no body', async () => {
  const app = await boot()
  try {
    const response = await fetch(app.url + CONFIG_PATH, { method: 'HEAD' })
    assert.equal(response.status, 200)
    assert.equal(await response.text(), '')
  } finally {
    await app.close()
  }
})

test('a request without the token is refused with a code, not a sentence', async () => {
  const app = await boot()
  try {
    const response = await fetch(app.url + CONNECTIONS_PATH)
    assert.equal(response.status, 403)
    assert.deepEqual(await response.json(), { ok: false, failure: { code: 'unauthorized', detail: '' } })
  } finally {
    await app.close()
  }
})

test('a token-carrying request lists connections', async () => {
  const app = await boot({
    listTargets: {
      async connections() { return { ok: true, targets: [{ id: 'c1', name: '库', type: 'mysql', host: null, port: null, database: null }] } },
      async databases() { return { ok: true, databases: [] } },
    },
  })
  try {
    const response = await fetch(app.url + CONNECTIONS_PATH, { headers: { [TOKEN_HEADER]: 'tok' } })
    assert.equal(response.status, 200)
    const body = await response.json()
    assert.equal(body.ok, true)
    assert.equal(body.targets[0].name, '库')
  } finally {
    await app.close()
  }
})

test('databases pass the connection id through', async () => {
  let asked = null
  const app = await boot({
    listTargets: {
      async connections() { return { ok: true, targets: [] } },
      async databases(connectionId) { asked = connectionId; return { ok: true, databases: ['app_db'] } },
    },
  })
  try {
    const response = await fetch(app.url + DATABASES_PATH + '?connectionId=c9', { headers: { [TOKEN_HEADER]: 'tok' } })
    assert.equal(response.status, 200)
    assert.equal(asked, 'c9')
    assert.deepEqual((await response.json()).databases, ['app_db'])
  } finally {
    await app.close()
  }
})

// Regression: the abort signal must follow the response, not the request. A
// signal wired to the request's 'close' event is already aborted by the time the
// use case runs, which silently turned every run into a cancellation.
test('a run survives its own request body being read', async () => {
  const app = await boot()
  try {
    const response = await post(app.url + EXECUTE_PATH, { sql: 'SELECT 1', connectionId: 'c1', database: null, maxRows: null }, {
      [TOKEN_HEADER]: 'tok',
    })
    assert.equal(response.status, 200)
    const body = await response.json()
    assert.equal(body.ok, true)
    assert.equal(app.seen.length, 1)
    assert.equal(app.seen[0].signal.aborted, false)
    assert.deepEqual(app.seen[0].command, { sql: 'SELECT 1', connectionId: 'c1', database: null, maxRows: null })
  } finally {
    await app.close()
  }
})

test('a client that disconnects aborts the use case', async () => {
  let observed = null
  const app = await boot({
    executeSql: {
      async run(_command, signal) {
        observed = signal
        await new Promise(resolve => { setTimeout(resolve, 120) })
        return { ok: true, result: RESULT }
      },
    },
  })
  try {
    const controller = new AbortController()
    const pending = fetch(app.url + EXECUTE_PATH, {
      method: 'POST',
      headers: { 'content-type': 'application/json', [TOKEN_HEADER]: 'tok' },
      body: JSON.stringify({ sql: 'SELECT 1', connectionId: 'c1', database: null, maxRows: null }),
      signal: controller.signal,
    }).catch(() => undefined)
    await new Promise(resolve => { setTimeout(resolve, 30) })
    controller.abort()
    await new Promise(resolve => { setTimeout(resolve, 200) })
    assert.equal(observed?.aborted, true)
    await pending
  } finally {
    await app.close()
  }
})

test('a cross-origin post is refused even with a valid token', async () => {
  const app = await boot()
  try {
    const response = await post(app.url + EXECUTE_PATH, { sql: 'SELECT 1', connectionId: 'c1', database: null, maxRows: null }, {
      [TOKEN_HEADER]: 'tok',
      origin: 'http://evil.example',
    })
    assert.equal(response.status, 403)
  } finally {
    await app.close()
  }
})

test('the wrong verb is refused with an allow header', async () => {
  const app = await boot()
  try {
    const response = await fetch(app.url + EXECUTE_PATH, { headers: { [TOKEN_HEADER]: 'tok' } })
    assert.equal(response.status, 405)
    assert.equal(response.headers.get('allow'), 'POST')
  } finally {
    await app.close()
  }
})

test('an invalid body is refused before the use case runs', async () => {
  const app = await boot()
  try {
    const response = await post(app.url + EXECUTE_PATH, '{"sql":""}', { [TOKEN_HEADER]: 'tok' })
    assert.equal(response.status, 400)
    const body = await response.json()
    assert.equal(body.ok, false)
    assert.equal(body.failure.code, 'gateway-error')
    assert.equal(app.seen.length, 0)
  } finally {
    await app.close()
  }
})

test('a failing use case answers 502 with its code and detail', async () => {
  const app = await boot({
    executeSql: {
      async run() { return { ok: false, failure: { code: 'read-only-blocked', detail: '' } } },
    },
  })
  try {
    const response = await post(app.url + EXECUTE_PATH, { sql: 'DELETE FROM t', connectionId: 'c1', database: null, maxRows: null }, {
      [TOKEN_HEADER]: 'tok',
    })
    assert.equal(response.status, 502)
    assert.deepEqual(await response.json(), { ok: false, failure: { code: 'read-only-blocked', detail: '' } })
  } finally {
    await app.close()
  }
})

test('columns enrich the headers without a token-less request getting through', async () => {
  const app = await boot()
  try {
    const denied = await post(app.url + COLUMNS_PATH, { sql: 'SELECT id FROM t', connectionId: 'c1', database: null })
    assert.equal(denied.status, 403)
    assert.equal(app.describeSeen.length, 0)
  } finally {
    await app.close()
  }
})

test('columns pass the executed source and its target through, and answer inline', async () => {
  const columns = [{ name: 'id', type: 'bigint(20)', nullable: false, defaultValue: null, comment: '主键ID', primaryKey: true, table: 'app_db.t' }]
  const app = await boot({
    describeColumns: {
      async run() { return { columns, attempted: 1, failures: [] } },
    },
  })
  try {
    const response = await post(
      app.url + COLUMNS_PATH,
      { sql: 'SELECT id FROM t', connectionId: 'c1', database: 'app_db' },
      { [TOKEN_HEADER]: 'tok' },
    )
    assert.equal(response.status, 200)
    assert.deepEqual(await response.json(), { ok: true, columns, attempted: 1, failures: [] })
  } finally {
    await app.close()
  }
})

test('the columns route validates its body before the lookup runs', async () => {
  const app = await boot()
  try {
    const response = await post(app.url + COLUMNS_PATH, '{"sql":"SELECT 1"}', { [TOKEN_HEADER]: 'tok' })
    assert.equal(response.status, 400)
    assert.equal(app.describeSeen.length, 0)
  } finally {
    await app.close()
  }
})

test('a cross-origin columns request is refused', async () => {
  const app = await boot()
  try {
    const response = await post(
      app.url + COLUMNS_PATH,
      { sql: 'SELECT 1 FROM t', connectionId: 'c1', database: null },
      { [TOKEN_HEADER]: 'tok', origin: 'http://evil.example' },
    )
    assert.equal(response.status, 403)
  } finally {
    await app.close()
  }
})

test('the columns route answers GET with a 405', async () => {
  const app = await boot()
  try {
    const response = await fetch(app.url + COLUMNS_PATH, { headers: { [TOKEN_HEADER]: 'tok' } })
    assert.equal(response.status, 405)
    assert.equal(response.headers.get('allow'), 'POST')
  } finally {
    await app.close()
  }
})

test('disposing the plugin unregisters every route', async () => {
  const app = await boot()
  const before = await fetch(app.url + CONFIG_PATH)
  assert.equal(before.status, 200)
  app.dispose()
  const after = await fetch(app.url + CONFIG_PATH)
  assert.equal(after.status, 404)
  await app.close()
})

test('the schema route lists tables for an empty table list', async () => {
  const app = await boot()
  try {
    const response = await post(app.url + SCHEMA_PATH, { connectionId: 'c1', database: 'app_db', tables: [] }, { [TOKEN_HEADER]: 'tok' })
    assert.equal(response.status, 200)
    const payload = await response.json()
    assert.deepEqual(payload.tables, [{ name: 't1', kind: 'BASE TABLE', comment: '表一' }])
    assert.deepEqual(app.schemaSeen, [{ connectionId: 'c1', database: 'app_db', tables: [] }])
  } finally {
    await app.close()
  }
})

test('the schema route rejects a missing token and a malformed table list', async () => {
  const app = await boot()
  try {
    const denied = await post(app.url + SCHEMA_PATH, { connectionId: 'c1', database: null, tables: [] })
    assert.equal(denied.status, 403)
    const bad = await post(app.url + SCHEMA_PATH, { connectionId: 'c1', database: null, tables: [1] }, { [TOKEN_HEADER]: 'tok' })
    assert.equal(bad.status, 400)
    assert.equal(app.schemaSeen.length, 0)
  } finally {
    await app.close()
  }
})

test('table details require authorization and a single safe identifier, and preserve partial results', async () => {
  const seen = []
  const app = await boot({ tableDetails: {
    async describeTable(command) { seen.push(command); return [{ name: 'id' }] },
    async readTableDdl() { throw new Error('not allowed by DBX') },
  } })
  try {
    const url = app.url + TABLE_DETAILS_PATH
    const body = { connectionId: 'run-target', database: 'run-db', table: 'other.events' }
    assert.equal((await post(url, body)).status, 403)
    assert.equal((await post(url, body, { [TOKEN_HEADER]: 'tok', origin: 'https://other.example' })).status, 403)
    assert.equal((await post(url, { ...body, table: 'events; SELECT 1' }, { [TOKEN_HEADER]: 'tok' })).status, 400)
    assert.equal(seen.length, 0)
    const response = await post(url, body, { [TOKEN_HEADER]: 'tok' })
    assert.equal(response.status, 200)
    assert.deepEqual(await response.json(), { ok: true, columns: { ok: true, value: [{ name: 'id' }] }, ddl: { ok: false, detail: 'not allowed by DBX' } })
    assert.deepEqual(seen, [{ connectionId: 'run-target', database: 'run-db', table: { schema: 'other', table: 'events', qualified: 'other.events' } }])
  } finally { await app.close() }
})

test('health endpoint requires auth and returns DBX tool readiness', async () => {
  const app = await boot({
    health: () => ({
      ok: false,
      toolsService: true,
      serverName: 'dbx',
      registeredTools: ['mcp__dbx__dbx_list_connections'],
      missingCoreTools: ['mcp__dbx__dbx_execute_query'],
      desktopHandoffAvailable: false,
    }),
  })
  try {
    assert.equal((await fetch(app.url + HEALTH_PATH)).status, 403)
    const response = await fetch(app.url + HEALTH_PATH, { headers: { [TOKEN_HEADER]: 'tok' } })
    assert.equal(response.status, 200)
    const payload = await response.json()
    assert.equal(payload.ok, false)
    assert.deepEqual(payload.missingCoreTools, ['mcp__dbx__dbx_execute_query'])
  } finally { await app.close() }
})

test('open-in-dbx enforces readOnly and forwards safe SQL to desktop handoff', async () => {
  const calls = []
  const app = await boot({
    desktopHandoff: {
      async executeAndShow(cmd) { calls.push(cmd); return 'Shown in DBX' },
      async openTable(cmd) { calls.push(cmd); return 'Table opened' },
    },
  })
  try {
    const url = app.url + OPEN_IN_DBX_PATH
    assert.equal((await post(url, { connectionId: 'c1', database: 'db', sql: 'SELECT 1' })).status, 403)
    const blocked = await post(url, { connectionId: 'c1', database: 'db', sql: 'DELETE FROM t' }, { [TOKEN_HEADER]: 'tok' })
    assert.equal(blocked.status, 400)
    const blockedBody = await blocked.json()
    assert.equal(blockedBody.ok, false)
    assert.equal(blockedBody.failure.code, 'read-only-blocked')
    assert.equal(calls.length, 0)

    const okRes = await post(url, { connectionId: 'c1', database: 'db', sql: 'SELECT 1' }, { [TOKEN_HEADER]: 'tok' })
    assert.equal(okRes.status, 200)
    assert.deepEqual(await okRes.json(), { ok: true, detail: 'Shown in DBX' })
    assert.deepEqual(calls, [{ connectionId: 'c1', database: 'db', sql: 'SELECT 1' }])

    const tblRes = await post(app.url + OPEN_TABLE_IN_DBX_PATH, { connectionId: 'c1', database: 'db', table: 'analytics.events' }, { [TOKEN_HEADER]: 'tok' })
    assert.equal(tblRes.status, 200)
    assert.deepEqual(await tblRes.json(), { ok: true, detail: 'Table opened' })
    assert.deepEqual(calls[1], { connectionId: 'c1', database: 'db', table: { schema: 'analytics', table: 'events', qualified: 'analytics.events' } })
  } finally { await app.close() }
})

test('execute forwards optional SLS timeRange, topic, and powerSql and rejects invalid types', async () => {
  const app = await boot()
  try {
    const url = app.url + EXECUTE_PATH
    const okRes = await post(url, {
      connectionId: 'sls:cn-beijing:proj',
      database: 'app-logs',
      sql: '* | select count(*) as cnt',
      maxRows: 100,
      timeRange: 'last_6h',
      topic: 'api',
      powerSql: true,
    }, { [TOKEN_HEADER]: 'tok' })
    assert.equal(okRes.status, 200)
    assert.equal(app.seen[0].command.timeRange, 'last_6h')
    assert.equal(app.seen[0].command.topic, 'api')
    assert.equal(app.seen[0].command.powerSql, true)

    const badRes = await post(url, {
      connectionId: 'sls:cn-beijing:proj',
      database: 'app-logs',
      sql: '* | select 1',
      maxRows: 100,
      powerSql: 'yes',
    }, { [TOKEN_HEADER]: 'tok' })
    assert.equal(badRes.status, 400)
  } finally { await app.close() }
})

test('dms-order routes return 502 tool-unavailable when disabled', async () => {
  const app = await boot()
  try {
    const meta = await fetch(app.url + DMS_ORDER_META_PATH, { headers: { [TOKEN_HEADER]: 'tok' } })
    assert.equal(meta.status, 502)
    assert.deepEqual(await meta.json(), { ok: false, failure: { code: 'tool-unavailable', detail: 'dms-order' } })

    const create = await post(app.url + DMS_ORDER_CREATE_PATH, {
      connectionId: 'dms:inst-1:mysql',
      database: 'app_db',
      sql: 'UPDATE t SET a = 1 WHERE id = 1',
      comment: 'fix data',
      classify: 'data_fix',
      execMode: 'COMMITOR',
      estimateAffectRows: 1,
    }, { [TOKEN_HEADER]: 'tok' })
    assert.equal(create.status, 502)
    assert.deepEqual(await create.json(), { ok: false, failure: { code: 'tool-unavailable', detail: 'dms-order' } })
  } finally { await app.close() }
})

test('dms-order routes enforce auth, method, same-origin, validation, happy paths, and error mapping', async () => {
  const calls = []
  const metadata = {
    classifyList: [{ key: 'data_fix', value: 'Data fix' }],
    execModeList: [{ key: 'COMMITOR', value: 'Run after approval' }],
  }
  const summary = {
    orderId: 1001,
    statusCode: 'new',
    statusDesc: 'Draft',
    workflowStatusDesc: null,
    comment: 'fix row',
    committer: 'alice',
    gmtCreate: '2026-12-31 10:00:00',
    taskId: 501,
    actualAffectRows: 1,
    estimateAffectRows: 1,
    execMode: 'COMMITOR',
    detailUrl: 'https://dms.aliyun.com/order/page/DATA_CORRECT/detail/1001',
    checks: [],
    precheckFinished: true,
    precheckPassed: true,
    canSubmitApproval: true,
  }
  const confirmInfo = {
    dbNum: 1,
    sqlNum: 1,
    sqlNumOfSuccess: 1,
    totalAffectRows: 1,
    estimateAffectRows: 1,
    ignoreAffectRows: false,
  }
  const dmsOrders = {
    async getMetadata() { calls.push('meta'); return metadata },
    async searchUsers(q) { calls.push('users:' + q); return [{ id: 7, nickName: 'Alice' }] },
    async createOrder(input) {
      calls.push('create:' + input.database)
      return { orderId: 1001, detailUrl: summary.detailUrl }
    },
    async getOrderDetail(orderId) {
      calls.push('detail:' + String(orderId))
      if (orderId === 401) throw new GatewayError('auth-required', 'DMS login required')
      return summary
    },
    async modifyAffectRows(orderId, rows) { calls.push('rows:' + String(orderId) + ':' + String(rows)) },
    async modifyExecSqlAndRetry(orderId, sql) { calls.push('sql:' + String(orderId) + ':' + sql) },
    async getSubmitConfirmInfo(orderId) {
      calls.push('confirm:' + String(orderId))
      if (orderId === 403) throw new GatewayError('permission-denied', 'blocked')
      return confirmInfo
    },
    async submitOrderApproval(orderId) { calls.push('submit:' + String(orderId)) },
    async closeOrder(orderId, message) { calls.push('close:' + String(orderId) + ':' + message) },
    async listMyOrders(opts) {
      calls.push('list:' + String(opts.pageNumber) + ':' + String(opts.pageSize) + ':' + String(opts.orderStatus) + ':' + String(opts.pluginType ?? '') + ':' + String(opts.searchContent ?? ''))
      return {
        items: [{
          orderId: 1001,
          pluginType: 'DC_COMMON',
          comment: 'fix row',
          committer: 'alice',
          gmtCreate: '2026-12-31 10:00:00',
          gmtModified: '2026-12-31 10:05:00',
          statusCode: 'closed',
          statusDesc: 'Closed',
          handlerNames: [],
          detailUrl: summary.detailUrl,
        }],
        totalCount: 1,
        pageNumber: opts.pageNumber ?? 1,
        pageSize: opts.pageSize ?? 20,
      }
    },
  }
  const app = await boot({ dmsOrders })
  const auth = { [TOKEN_HEADER]: 'tok' }
  try {
    // Auth, verb, and cross-origin checks
    assert.equal((await fetch(app.url + DMS_ORDER_META_PATH)).status, 403)
    assert.equal((await post(app.url + DMS_ORDER_META_PATH, {}, auth)).status, 405)
    assert.equal((await fetch(app.url + DMS_ORDER_CREATE_PATH, { headers: auth })).status, 405)
    assert.equal((await post(app.url + DMS_ORDER_CREATE_PATH, {}, { ...auth, origin: 'http://evil.example' })).status, 403)

    // Validation checks
    assert.equal((await fetch(app.url + DMS_ORDER_DETAIL_PATH + '?orderId=abc', { headers: auth })).status, 400)
    assert.equal((await fetch(app.url + DMS_ORDER_DETAIL_PATH + '?orderId=0', { headers: auth })).status, 400)
    assert.equal((await fetch(app.url + DMS_ORDER_CONFIRM_INFO_PATH, { headers: auth })).status, 400)
    assert.equal((await post(app.url + DMS_ORDER_CREATE_PATH, { connectionId: 'dms:i:mysql', database: 'd', sql: '   ', comment: 'c', classify: 'k', execMode: 'm', estimateAffectRows: 1 }, auth)).status, 400)
    assert.equal((await post(app.url + DMS_ORDER_CREATE_PATH, { connectionId: 'dms:i:mysql', database: 'd', sql: 'UPDATE t SET a=1', comment: 'c', classify: 'k', execMode: 'm', estimateAffectRows: 0 }, auth)).status, 400)
    assert.equal((await post(app.url + DMS_ORDER_CREATE_PATH, { connectionId: 'dms:i:mysql', database: 'd', sql: 'UPDATE t SET a=1', comment: 'c', classify: 'k', execMode: 'm', estimateAffectRows: 1, relatedUserIds: ['bad'] }, auth)).status, 400)
    assert.equal((await post(app.url + DMS_ORDER_MODIFY_ROWS_PATH, { orderId: 1001, estimateAffectRows: 1.5 }, auth)).status, 400)
    assert.equal((await post(app.url + DMS_ORDER_MODIFY_SQL_PATH, { orderId: 1001, sql: '' }, auth)).status, 400)
    assert.equal((await post(app.url + DMS_ORDER_SUBMIT_PATH, { orderId: -1 }, auth)).status, 400)
    assert.equal((await post(app.url + DMS_ORDER_CLOSE_PATH, { orderId: 1001, message: '  ' }, auth)).status, 400)
    assert.equal((await fetch(app.url + DMS_ORDER_LIST_PATH + '?pageNumber=0', { headers: auth })).status, 400)
    assert.equal((await fetch(app.url + DMS_ORDER_LIST_PATH + '?pageSize=99', { headers: auth })).status, 400)
    assert.equal((await fetch(app.url + DMS_ORDER_LIST_PATH + '?orderStatus=BOGUS', { headers: auth })).status, 400)
    assert.equal(calls.length, 0)

    // Happy paths across all 9 routes
    assert.deepEqual(await (await fetch(app.url + DMS_ORDER_META_PATH, { headers: auth })).json(), { ok: true, metadata })
    assert.deepEqual(await (await fetch(app.url + DMS_ORDER_USERS_PATH + '?q=ali', { headers: auth })).json(), { ok: true, users: [{ id: 7, nickName: 'Alice' }] })
    assert.deepEqual(await (await post(app.url + DMS_ORDER_CREATE_PATH, {
      connectionId: 'dms:inst-1:mysql',
      database: 'app_db',
      sql: 'UPDATE t SET a = 1 WHERE id = 1;',
      rollbackSql: 'UPDATE t SET a = 0 WHERE id = 1;',
      comment: 'fix row',
      classify: 'data_fix',
      execMode: 'COMMITOR',
      estimateAffectRows: 1,
      relatedUserIds: [7],
    }, auth)).json(), { ok: true, orderId: 1001, detailUrl: summary.detailUrl })
    assert.deepEqual(await (await fetch(app.url + DMS_ORDER_DETAIL_PATH + '?orderId=1001', { headers: auth })).json(), { ok: true, order: summary })
    assert.deepEqual(await (await post(app.url + DMS_ORDER_MODIFY_ROWS_PATH, { orderId: 1001, estimateAffectRows: 2 }, auth)).json(), { ok: true })
    assert.deepEqual(await (await post(app.url + DMS_ORDER_MODIFY_SQL_PATH, { orderId: 1001, sql: 'UPDATE t SET a = 2 WHERE id = 1;' }, auth)).json(), { ok: true })
    assert.deepEqual(await (await fetch(app.url + DMS_ORDER_CONFIRM_INFO_PATH + '?orderId=1001', { headers: auth })).json(), { ok: true, confirmInfo })
    assert.deepEqual(await (await post(app.url + DMS_ORDER_SUBMIT_PATH, { orderId: 1001 }, auth)).json(), { ok: true })
    assert.deepEqual(await (await post(app.url + DMS_ORDER_CLOSE_PATH, { orderId: 1001, message: 'cancel draft' }, auth)).json(), { ok: true })
    const listResp = await (await fetch(app.url + DMS_ORDER_LIST_PATH + '?pageNumber=2&pageSize=10&orderStatus=RUNNING&onlyDataChange=true&searchContent=seed', { headers: auth })).json()
    assert.equal(listResp.ok, true)
    assert.equal(listResp.page.totalCount, 1)
    assert.equal(listResp.page.items[0].orderId, 1001)

    assert.deepEqual(calls, [
      'meta',
      'users:ali',
      'create:app_db',
      'detail:1001',
      'rows:1001:2',
      'sql:1001:UPDATE t SET a = 2 WHERE id = 1;',
      'confirm:1001',
      'submit:1001',
      'close:1001:cancel draft',
      'list:2:10:RUNNING:DATA_CORRECT:seed',
    ])

    // Gateway error code preservation
    const authErr = await fetch(app.url + DMS_ORDER_DETAIL_PATH + '?orderId=401', { headers: auth })
    assert.equal(authErr.status, 502)
    assert.deepEqual(await authErr.json(), { ok: false, failure: { code: 'auth-required', detail: 'DMS login required' } })

    const permErr = await fetch(app.url + DMS_ORDER_CONFIRM_INFO_PATH + '?orderId=403', { headers: auth })
    assert.equal(permErr.status, 502)
    assert.deepEqual(await permErr.json(), { ok: false, failure: { code: 'permission-denied', detail: 'blocked' } })
  } finally { await app.close() }
})
