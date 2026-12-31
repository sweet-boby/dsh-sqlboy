import assert from 'node:assert/strict'
import { test } from 'node:test'
import { GatewayError } from '../lib/application/ports.js'
import {
  DMS_DATABASE_CACHE_TTL_MS,
  DMS_TABLE_CACHE_TTL_MS,
  DmsSqlGateway,
} from '../lib/infrastructure/dms/dms-sql-gateway.js'

const sig = () => new AbortController().signal

function fakeBridge(handler) {
  const calls = []
  return {
    driver: 'cdp',
    available: true,
    calls,
    async evaluateOnDms(fnBody, arg, signal, options) {
      calls.push({ fnBody, arg, signal, options })
      return await handler(fnBody, arg, signal, calls.length, options)
    },
    async dispose() {},
  }
}

function sampleDbPage(extra = []) {
  return JSON.stringify({
    root: [
      {
        dbId: '1001',
        instanceId: 'inst-prod-1',
        alias: 'orders-prod',
        schemaName: 'orders_db',
        dbType: 'mysql',
        envType: 'product',
        host: 'db-prod.example.invalid',
        port: '3306',
        idc: 'cn-beijing',
        permTypeList: ['1'],
      },
      {
        dbId: '1002',
        instanceId: 'inst-prod-1',
        alias: 'orders-prod',
        schemaName: 'archive_db',
        dbType: 'mysql',
        envType: 'product',
        host: 'db-prod.example.invalid',
        port: '3306',
        idc: 'cn-beijing',
        permType: '1',
      },
      {
        dbId: '1003',
        instanceId: 'inst-dev-1',
        alias: 'orders-dev',
        schemaName: 'orders_dev',
        dbType: 'mysql',
        envType: 'dev',
        host: 'db-dev.example.invalid',
        port: '3306',
        idc: 'cn-beijing',
        permTypeList: ['1'],
      },
      {
        dbId: '1004',
        instanceId: 'inst-prod-1',
        alias: 'orders-prod',
        schemaName: 'no_perm_db',
        dbType: 'mysql',
        envType: 'product',
        permTypeList: ['2'],
      },
      ...extra,
    ],
  })
}

function okPrecheck(sqlTypes = ['SELECT'], maxReturnRow = 200) {
  return JSON.stringify({
    data: {
      Data: {
        AuthorizationResult: { Authorized: true },
        SqlReviewResult: { ReviewBlock: false },
        Attributes: { ResultSetMaxReturnRow: maxReturnRow },
        SqlInfoList: sqlTypes.map(SqlType => ({ SqlType })),
      },
    },
  })
}

test('DmsSqlGateway groups authorized databases into connections, honors prodOnly, and caches for 5 min', async t => {
  t.mock.timers.enable({ apis: ['Date'] })
  const bridge = fakeBridge(() => ({ ok: true, pages: [sampleDbPage()] }))
  const gw = new DmsSqlGateway({ bridge, readOnly: true, prodOnly: true, queryTimeoutMs: 5000 })

  const conns = await gw.listConnections(sig())
  assert.deepEqual(conns, [
    {
      id: 'dms:inst-prod-1:mysql',
      name: 'orders-prod',
      type: 'mysql',
      host: 'db-prod.example.invalid',
      port: '3306',
      database: null,
      description: 'cn-beijing',
      source: 'dms',
      env: 'product',
    },
  ])

  const dbs = await gw.listDatabases('dms:inst-prod-1:mysql', sig())
  assert.deepEqual(dbs, ['archive_db', 'orders_db'])
  assert.equal(bridge.calls.length, 1)

  t.mock.timers.tick(DMS_DATABASE_CACHE_TTL_MS - 1)
  await gw.listDatabases('dms:inst-prod-1:mysql', sig())
  assert.equal(bridge.calls.length, 1)

  t.mock.timers.tick(2)
  await gw.listDatabases('dms:inst-prod-1:mysql', sig())
  assert.equal(bridge.calls.length, 2)
})

test('DmsSqlGateway listTables caches results for 10 min and returns empty without database', async t => {
  t.mock.timers.enable({ apis: ['Date'] })
  const bridge = fakeBridge(fnBody => {
    if (fnBody.includes('database/query/min')) {
      return { ok: true, pages: [sampleDbPage()] }
    }
    return {
      ok: true,
      rawJson: JSON.stringify({
        root: {
          users: { ___cm__comment: 'User accounts' },
          orders: { ___cm__comment: '' },
        },
      }),
    }
  })
  const gw = new DmsSqlGateway({ bridge, readOnly: true, prodOnly: false, queryTimeoutMs: 5000 })

  assert.deepEqual(await gw.listTables({ connectionId: 'dms:inst-prod-1:mysql', database: null }, sig()), [])

  const tables = await gw.listTables({ connectionId: 'dms:inst-prod-1:mysql', database: 'orders_db' }, sig())
  assert.deepEqual(tables, [
    { name: 'users', comment: 'User accounts', kind: '' },
    { name: 'orders', comment: '', kind: '' },
  ])
  assert.equal(bridge.calls.length, 2)

  t.mock.timers.tick(DMS_TABLE_CACHE_TTL_MS - 1)
  await gw.listTables({ connectionId: 'dms:inst-prod-1:mysql', database: 'orders_db' }, sig())
  assert.equal(bridge.calls.length, 2)

  t.mock.timers.tick(2)
  await gw.listTables({ connectionId: 'dms:inst-prod-1:mysql', database: 'orders_db' }, sig())
  // Both the 10-min table cache and the 5-min DB cache have expired, so both refresh.
  assert.equal(bridge.calls.length, 4)
})

test('DmsSqlGateway execute parses META/ROWS/EOF, handles describeTable and readTableDdl', async () => {
  const executedSqls = []
  const bridge = fakeBridge((fnBody, arg) => {
    if (fnBody.includes('database/query/min')) {
      return { ok: true, pages: [sampleDbPage()] }
    }
    assert.equal(fnBody.includes('UpdateSqlConsoleCache'), false)
    assert.equal(fnBody.includes('setInfos'), true)
    assert.equal(fnBody.includes("column_truncate: '16384'"), true)
    executedSqls.push(arg.sql)
    if (arg.sql.startsWith('SHOW FULL COLUMNS FROM ') || arg.sql.startsWith('DESCRIBE ')) {
      return {
        ok: true,
        precheckRaw: okPrecheck([arg.sql.startsWith('SHOW ') ? 'SHOW' : 'DESCRIBE']),
        frames: [
          {
            type: 'META',
            columnMetas: [
              { columnLabel: 'Field' },
              { columnLabel: 'Type' },
              { columnLabel: 'Collation' },
              { columnLabel: 'Null' },
              { columnLabel: 'Key' },
              { columnLabel: 'Default' },
              { columnLabel: 'Extra' },
              { columnLabel: 'Comment' },
            ],
          },
          {
            type: 'ROWS',
            rows: [['id', 'bigint', null, 'NO', 'PRI', null, 'auto_increment', 'PK']],
          },
          { type: 'EOF' },
        ],
      }
    }
    if (arg.sql.startsWith('SHOW CREATE TABLE ')) {
      return {
        ok: true,
        precheckRaw: okPrecheck(['SHOW']),
        frames: [
          {
            type: 'META',
            columnMetas: [{ columnLabel: 'Table' }, { columnLabel: 'Create Table' }],
          },
          {
            type: 'ROWS',
            rows: [['odd`name', 'CREATE TABLE `odd``name` (id bigint PRIMARY KEY)']],
          },
          { type: 'EOF' },
        ],
      }
    }
    return {
      ok: true,
      precheckRaw: okPrecheck(['SELECT'], 200),
      frames: [
        {
          type: 'META',
          columnMetas: [
            { columnLabel: 'ok', columnTypeName: 'BIGINT', nullable: false, tableName: '' },
            { columnLabel: 'note', columnTypeName: 'VARCHAR', nullable: true, tableName: '' },
          ],
        },
        { type: 'ROWS', rows: [[1, null], [2, '']] },
        { type: 'EOF', attributes: { TotalRowCount: 2 } },
      ],
    }
  })

  const gw = new DmsSqlGateway({ bridge, readOnly: true, prodOnly: true, queryTimeoutMs: 5000 })
  const res = await gw.execute({
    sql: 'SELECT 1 AS ok, NULL AS note',
    connectionId: 'dms:inst-prod-1:mysql',
    database: 'orders_db',
    maxRows: 50,
  }, sig())
  assert.deepEqual(res.columns, ['ok', 'note'])
  assert.deepEqual(res.rows, [
    [{ text: '1', isNull: false }, { text: 'NULL', isNull: true }],
    [{ text: '2', isNull: false }, { text: '', isNull: false }],
  ])
  assert.equal(res.columnMeta?.length, 2)
  assert.equal(res.truncated, false)

  const cols = await gw.describeTable({
    connectionId: 'dms:inst-prod-1:mysql',
    database: 'orders_db',
    table: { schema: null, table: 'odd`name' },
  }, sig())
  assert.deepEqual(cols, [
    { name: 'id', type: 'bigint', nullable: false, defaultValue: null, comment: 'PK', primaryKey: true, table: 'odd`name', key: 'PRI', extra: 'auto_increment' },
  ])

  // Second call hits columnCache without issuing another query.
  const cachedCols = await gw.describeTable({
    connectionId: 'dms:inst-prod-1:mysql',
    database: 'orders_db',
    table: { schema: 'orders_db', table: 'odd`name', qualified: 'orders_db.odd`name' },
  }, sig())
  assert.equal(cachedCols[0].table, 'orders_db.odd`name')

  const ddl = await gw.readTableDdl({
    connectionId: 'dms:inst-prod-1:mysql',
    database: 'orders_db',
    table: { schema: null, table: 'odd`name' },
  }, sig())
  assert.deepEqual(ddl, { text: 'CREATE TABLE `odd``name` (id bigint PRIMARY KEY)', truncated: false })
  assert.equal(executedSqls[1], 'SHOW FULL COLUMNS FROM `odd``name`')
  assert.equal(executedSqls[2], 'SHOW CREATE TABLE `odd``name`')
  assert.equal(executedSqls.length, 3)
})

test('DmsSqlGateway describeTable falls back to DESCRIBE when SHOW FULL COLUMNS fails with gateway-error', async () => {
  const seen = []
  const bridge = fakeBridge((fnBody, arg) => {
    if (fnBody.includes('database/query/min')) return { ok: true, pages: [sampleDbPage()] }
    seen.push(arg.sql)
    if (arg.sql.startsWith('SHOW FULL COLUMNS FROM ')) {
      return { ok: false, stage: 'ws', error: 'syntax not supported' }
    }
    return {
      ok: true,
      precheckRaw: okPrecheck(['DESCRIBE']),
      frames: [
        { type: 'META', columnMetas: [{ columnLabel: 'Field' }, { columnLabel: 'Type' }, { columnLabel: 'Null' }, { columnLabel: 'Key' }] },
        { type: 'ROWS', rows: [['code', 'varchar(32)', 'NO', 'UNI']] },
        { type: 'EOF' },
      ],
    }
  })
  const gw = new DmsSqlGateway({ bridge, readOnly: true, prodOnly: true, queryTimeoutMs: 5000 })
  const cols = await gw.describeTable({
    connectionId: 'dms:inst-prod-1:mysql',
    database: 'orders_db',
    table: { schema: null, table: 'items', qualified: 'items' },
  }, sig())
  assert.deepEqual(seen, ['SHOW FULL COLUMNS FROM `items`', 'DESCRIBE `items`'])
  assert.deepEqual(cols, [
    { name: 'code', type: 'varchar(32)', nullable: false, defaultValue: null, comment: '', primaryKey: false, table: 'items', key: 'UNI' },
  ])
})

test('DmsSqlGateway surfaces auth-required, permission-denied, missing database, and readOnly rejections', async () => {
  let mode = 'auth-db'
  const bridge = fakeBridge(fnBody => {
    if (fnBody.includes('database/query/min')) {
      if (mode === 'auth-db') return { authRequired: true }
      return { ok: true, pages: [sampleDbPage()] }
    }
    if (mode === 'auth-exec') return { authRequired: true }
    if (mode === 'precheck-deny') {
      return {
        ok: false,
        stage: 'precheck',
        precheckRaw: JSON.stringify({
          data: {
            Data: {
              AuthorizationResult: { Authorized: false, ErrorMessage: 'No table permission' },
              SqlReviewResult: { ReviewBlock: false },
            },
          },
        }),
      }
    }
    if (mode === 'readonly-block') {
      return {
        ok: false,
        stage: 'readonly',
        precheckRaw: okPrecheck(['DELETE']),
        blockedTypes: ['DELETE'],
      }
    }
    if (mode === 'readonly-bypass-guard') {
      return {
        ok: true,
        precheckRaw: okPrecheck(['UPDATE']),
        frames: [],
      }
    }
    if (mode === 'ws-error') {
      return {
        ok: true,
        precheckRaw: okPrecheck(['SELECT']),
        frames: [{ type: 'ERROR', message: 'permission denied for table secrets' }],
      }
    }
    return { ok: true, precheckRaw: okPrecheck(['SELECT']), frames: [{ type: 'EOF' }] }
  })

  const gw = new DmsSqlGateway({ bridge, readOnly: true, prodOnly: true, queryTimeoutMs: 5000 })

  await assert.rejects(
    () => gw.listConnections(sig()),
    err => err instanceof GatewayError && err.code === 'auth-required',
  )

  mode = 'ok'
  await assert.rejects(
    () => gw.execute({ sql: 'SELECT 1', connectionId: 'dms:inst-prod-1:mysql', database: null, maxRows: 10 }, sig()),
    err => err instanceof GatewayError && err.code === 'gateway-error' && err.message === 'DMS database is required',
  )

  await assert.rejects(
    () => gw.execute({ sql: 'SELECT 1', connectionId: 'dms:inst-prod-1:mysql', database: 'no_perm_db', maxRows: 10 }, sig()),
    err => err instanceof GatewayError && err.code === 'permission-denied',
  )

  mode = 'auth-exec'
  await assert.rejects(
    () => gw.execute({ sql: 'SELECT 1', connectionId: 'dms:inst-prod-1:mysql', database: 'orders_db', maxRows: 10 }, sig()),
    err => err instanceof GatewayError && err.code === 'auth-required',
  )

  mode = 'precheck-deny'
  await assert.rejects(
    () => gw.execute({ sql: 'SELECT 1', connectionId: 'dms:inst-prod-1:mysql', database: 'orders_db', maxRows: 10 }, sig()),
    err => err instanceof GatewayError && err.code === 'permission-denied' && err.message === 'No table permission',
  )

  mode = 'readonly-block'
  await assert.rejects(
    () => gw.execute({ sql: 'DELETE FROM t', connectionId: 'dms:inst-prod-1:mysql', database: 'orders_db', maxRows: 10 }, sig()),
    err => err instanceof GatewayError && err.code === 'permission-denied' && err.message.includes('DELETE'),
  )

  mode = 'readonly-bypass-guard'
  await assert.rejects(
    () => gw.execute({ sql: 'UPDATE t SET a = 1', connectionId: 'dms:inst-prod-1:mysql', database: 'orders_db', maxRows: 10 }, sig()),
    err => err instanceof GatewayError && err.code === 'permission-denied' && err.message.includes('UPDATE'),
  )

  mode = 'ws-error'
  await assert.rejects(
    () => gw.execute({ sql: 'SELECT * FROM secrets', connectionId: 'dms:inst-prod-1:mysql', database: 'orders_db', maxRows: 10 }, sig()),
    err => err instanceof GatewayError && err.code === 'permission-denied' && err.message.includes('permission denied'),
  )
})

test('DmsSqlGateway performs one silent forceReload retry on authRequired and recovers transparently', async () => {
  const evalOptions = []
  let execAttempts = 0
  const bridge = fakeBridge((fnBody, _arg, _signal, _callNum, options) => {
    if (fnBody.includes('database/query/min')) {
      return { ok: true, pages: [sampleDbPage()] }
    }
    execAttempts += 1
    evalOptions.push(options)
    if (execAttempts === 1) return { authRequired: true }
    return {
      ok: true,
      precheckRaw: okPrecheck(['SELECT']),
      frames: [
        { type: 'META', columnMetas: [{ columnLabel: 'ok', columnTypeName: 'BIGINT' }] },
        { type: 'ROWS', rows: [[1]] },
        { type: 'EOF', attributes: { TotalRowCount: 1 } },
      ],
    }
  })

  const gw = new DmsSqlGateway({ bridge, readOnly: true, prodOnly: true, queryTimeoutMs: 5000 })
  const res = await gw.execute({
    sql: 'SELECT 1 AS ok',
    connectionId: 'dms:inst-prod-1:mysql',
    database: 'orders_db',
    maxRows: 10,
  }, sig())
  assert.equal(execAttempts, 2)
  assert.equal(evalOptions[0], undefined)
  assert.deepEqual(evalOptions[1], { forceReload: true })
  assert.deepEqual(res.rows, [[{ text: '1', isNull: false }]])
})

test('DmsSqlGateway clears dbCache and tableCache when authRequired persists after forceReload', async () => {
  let dbCalls = 0
  let failAuth = false
  const bridge = fakeBridge((fnBody, _arg, _signal, _callNum, options) => {
    if (fnBody.includes('database/query/min')) {
      dbCalls += 1
      return { ok: true, pages: [sampleDbPage()] }
    }
    if (fnBody.includes('meta/table/list/name')) {
      if (failAuth) return { authRequired: true }
      return { ok: true, rawJson: JSON.stringify({ root: { orders: { ___cm__comment: '' } } }) }
    }
    if (failAuth) {
      assert.equal(options === undefined || options.forceReload === true, true)
      return { authRequired: true }
    }
    return { ok: true, precheckRaw: okPrecheck(['SELECT']), frames: [{ type: 'EOF' }] }
  })

  const gw = new DmsSqlGateway({ bridge, readOnly: true, prodOnly: true, queryTimeoutMs: 5000 })
  await gw.listTables({ connectionId: 'dms:inst-prod-1:mysql', database: 'orders_db' }, sig())
  assert.equal(dbCalls, 1)

  // Warm cache hit does not re-fetch DB list.
  await gw.listTables({ connectionId: 'dms:inst-prod-1:mysql', database: 'orders_db' }, sig())
  assert.equal(dbCalls, 1)

  // Persistent auth expiry after forceReload clears both caches.
  failAuth = true
  await assert.rejects(
    () => gw.execute({ sql: 'SELECT 1', connectionId: 'dms:inst-prod-1:mysql', database: 'orders_db', maxRows: 10 }, sig()),
    err => err instanceof GatewayError && err.code === 'auth-required',
  )

  failAuth = false
  await gw.listTables({ connectionId: 'dms:inst-prod-1:mysql', database: 'orders_db' }, sig())
  assert.equal(dbCalls, 2)
})

test('DmsSqlGateway in-page scripts detect HTTP 200 HTML login pages and InvalidSecToken JSON as authRequired', async () => {
  const capturedScripts = []
  const bridge = fakeBridge(fnBody => {
    capturedScripts.push(fnBody)
    if (fnBody.includes('database/query/min')) return { ok: true, pages: [sampleDbPage()] }
    if (fnBody.includes('meta/table/list/name')) return { ok: true, rawJson: JSON.stringify({ root: {} }) }
    return { ok: true, precheckRaw: okPrecheck(['SELECT']), frames: [{ type: 'EOF' }] }
  })

  const gw = new DmsSqlGateway({ bridge, readOnly: true, prodOnly: true, queryTimeoutMs: 5000 })
  await gw.listTables({ connectionId: 'dms:inst-prod-1:mysql', database: 'orders_db' }, sig())
  await gw.execute({ sql: 'SELECT 1', connectionId: 'dms:inst-prod-1:mysql', database: 'orders_db', maxRows: 10 }, sig())

  const [dbScript, tableScript, execScript] = capturedScripts
  const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor

  const runWithMockFetch = async (fnBody, arg, responseText) => {
    const prevFetch = globalThis.fetch
    const prevWindow = globalThis.window
    globalThis.window = { ALIYUN_CONSOLE_CONFIG: { SEC_TOKEN: 'tok', REGION_ID: 'cn-beijing' } }
    globalThis.fetch = async () => ({
      ok: true,
      status: 200,
      redirected: false,
      text: async () => responseText,
    })
    try {
      const fn = new AsyncFunction('arg', fnBody)
      return await fn(arg)
    } finally {
      globalThis.fetch = prevFetch
      globalThis.window = prevWindow
    }
  }

  assert.deepEqual(await runWithMockFetch(dbScript, { pageSize: 100 }, '<!doctype html><html>login</html>'), { authRequired: true })
  assert.deepEqual(await runWithMockFetch(tableScript, { dbId: '1001', dbName: 'orders_db' }, JSON.stringify({ code: 'InvalidSecToken' })), { authRequired: true })
  assert.deepEqual(
    await runWithMockFetch(execScript, { dbId: '1001', sql: 'SELECT 1', maxRows: 10, readOnly: true, readOnlyTypes: ['SELECT'], timeoutMs: 2000 }, JSON.stringify({ data: { code: 'ConsoleNeedLogin' } })),
    { authRequired: true },
  )

  const prevFetch = globalThis.fetch
  const prevWindow = globalThis.window
  globalThis.window = { ALIYUN_CONSOLE_CONFIG: { SEC_TOKEN: 'tok' } }
  globalThis.fetch = async () => { throw new Error('fetch should not run without region') }
  try {
    const AsyncFn = Object.getPrototypeOf(async function () {}).constructor
    const fn = new AsyncFn('arg', execScript)
    const missingRegion = await fn({ dbId: '1001', idc: null, sql: 'SELECT 1', maxRows: 10, readOnly: true, readOnlyTypes: ['SELECT'], timeoutMs: 2000 })
    assert.equal(missingRegion.ok, false)
    assert.equal(missingRegion.stage, 'credential')
    assert.match(missingRegion.error, /DMS region could not be determined/u)
  } finally {
    globalThis.fetch = prevFetch
    globalThis.window = prevWindow
  }
})
