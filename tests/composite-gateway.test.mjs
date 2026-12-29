import assert from 'node:assert/strict'
import { test } from 'node:test'
import { GatewayError } from '../lib/application/ports.js'
import { CompositeSqlGateway } from '../lib/infrastructure/composite-sql-gateway.js'

const signal = () => new AbortController().signal

const dbxTarget = { id: 'mysql-1', name: 'Test DB', type: 'mysql', host: '127.0.0.1', port: '3306', database: null }
const slsTarget = { id: 'sls:cn-beijing:proj', name: 'proj', type: 'sls', host: 'cn-beijing', port: null, database: null }
const dmsTarget = { id: 'dms:inst-1:mysql', name: 'DMS Demo', type: 'mysql', host: 'dms.example.internal', port: '3306', database: null, source: 'dms', env: 'product' }

function makeDbx(overrides = {}) {
  const calls = []
  return {
    calls,
    async listConnections() {
      calls.push('listConnections')
      if (overrides.failConnections) throw new GatewayError('tool-unavailable', 'dbx')
      return [dbxTarget]
    },
    async listDatabases(id) { calls.push('listDatabases:' + id); return ['app_db'] },
    async execute(cmd) {
      calls.push('execute:' + cmd.connectionId)
      return { columns: ['a'], rows: [], rowCount: 0, affectedRows: null, truncated: false, ragged: false, truncatedCells: 0, messages: [] }
    },
    async listTables(cmd) { calls.push('listTables:' + cmd.connectionId); return [] },
    async describeTable(cmd) { calls.push('describeTable:' + cmd.connectionId); return [] },
    async readTableDdl(cmd) { calls.push('readTableDdl:' + cmd.connectionId); return null },
    async executeAndShow(cmd) { calls.push('executeAndShow:' + cmd.connectionId); return 'ok' },
    async openTable(cmd) { calls.push('openTable:' + cmd.connectionId); return 'ok' },
  }
}

function makeSls(overrides = {}) {
  const calls = []
  return {
    calls,
    async listConnections() {
      calls.push('listConnections')
      if (overrides.failConnections) throw new GatewayError('tool-unavailable', 'aliyun')
      return [slsTarget]
    },
    async listDatabases(id) { calls.push('listDatabases:' + id); return ['app-logs'] },
    async execute(cmd) {
      calls.push('execute:' + cmd.connectionId)
      return { columns: ['cnt'], rows: [], rowCount: 0, affectedRows: null, truncated: false, ragged: false, truncatedCells: 0, messages: [] }
    },
    async listTables(cmd) { calls.push('listTables:' + cmd.connectionId); return [] },
    async describeTable(cmd) { calls.push('describeTable:' + cmd.connectionId); return [] },
    async readTableDdl(cmd) { calls.push('readTableDdl:' + cmd.connectionId); return null },
  }
}

function makeDms(overrides = {}) {
  const calls = []
  return {
    calls,
    async listConnections() {
      calls.push('listConnections')
      if (overrides.failConnections) throw new GatewayError('auth-required', 'dms')
      return [dmsTarget]
    },
    async listDatabases(id) { calls.push('listDatabases:' + id); return ['app_db'] },
    async execute(cmd) {
      calls.push('execute:' + cmd.connectionId)
      return { columns: ['id'], rows: [], rowCount: 0, affectedRows: null, truncated: false, ragged: false, truncatedCells: 0, messages: [] }
    },
    async listTables(cmd) { calls.push('listTables:' + cmd.connectionId); return [] },
    async describeTable(cmd) { calls.push('describeTable:' + cmd.connectionId); return [] },
    async readTableDdl(cmd) { calls.push('readTableDdl:' + cmd.connectionId); return { text: 'CREATE TABLE t (id INT)', truncated: false } },
  }
}

test('merges DBX and SLS connections and tolerates single-side failures', async () => {
  const both = new CompositeSqlGateway({ dbx: makeDbx(), sls: makeSls() })
  assert.deepEqual(await both.listConnections(signal()), [dbxTarget, slsTarget])

  const slsOnly = new CompositeSqlGateway({ dbx: makeDbx({ failConnections: true }), sls: makeSls() })
  assert.deepEqual(await slsOnly.listConnections(signal()), [slsTarget])

  const dbxOnly = new CompositeSqlGateway({ dbx: makeDbx(), sls: makeSls({ failConnections: true }) })
  assert.deepEqual(await dbxOnly.listConnections(signal()), [dbxTarget])

  const neither = new CompositeSqlGateway({ dbx: makeDbx({ failConnections: true }), sls: makeSls({ failConnections: true }) })
  await assert.rejects(() => neither.listConnections(signal()), error => error instanceof GatewayError && error.message === 'dbx')
})

test('routes operations by sls: prefix and blocks DBX desktop handoff for SLS', async () => {
  const dbx = makeDbx()
  const sls = makeSls()
  const gw = new CompositeSqlGateway({ dbx, sls })

  await gw.execute({ sql: '* | select 1', connectionId: 'sls:cn-beijing:proj', database: 'app-logs', maxRows: 10 }, signal())
  await gw.listDatabases('sls:cn-beijing:proj', signal())
  await gw.execute({ sql: 'SELECT 1', connectionId: 'mysql-1', database: 'app_db', maxRows: 10 }, signal())
  await gw.executeAndShow({ sql: 'SELECT 1', connectionId: 'mysql-1', database: 'app_db' }, signal())

  assert.deepEqual(sls.calls, ['execute:sls:cn-beijing:proj', 'listDatabases:sls:cn-beijing:proj'])
  assert.deepEqual(dbx.calls, ['execute:mysql-1', 'executeAndShow:mysql-1'])

  await assert.rejects(
    () => gw.executeAndShow({ sql: '* | select 1', connectionId: 'sls:cn-beijing:proj', database: 'app-logs' }, signal()),
    error => error instanceof GatewayError && error.code === 'tool-unavailable',
  )
  await assert.rejects(
    () => gw.openTable({ connectionId: 'sls:cn-beijing:proj', database: 'app-logs', table: { schema: null, table: 'app-logs', qualified: 'app-logs' } }, signal()),
    error => error instanceof GatewayError && error.code === 'tool-unavailable',
  )
})

test('merges DBX, SLS, and DMS connections with 3-way fault isolation and routing', async () => {
  const all = new CompositeSqlGateway({ dbx: makeDbx(), sls: makeSls(), dms: makeDms() })
  assert.deepEqual(await all.listConnections(signal()), [dbxTarget, slsTarget, dmsTarget])

  const dmsOnly = new CompositeSqlGateway({
    dbx: makeDbx({ failConnections: true }),
    sls: makeSls({ failConnections: true }),
    dms: makeDms(),
  })
  assert.deepEqual(await dmsOnly.listConnections(signal()), [dmsTarget])

  const dbxAndSls = new CompositeSqlGateway({
    dbx: makeDbx(),
    sls: makeSls(),
    dms: makeDms({ failConnections: true }),
  })
  assert.deepEqual(await dbxAndSls.listConnections(signal()), [dbxTarget, slsTarget])

  const none = new CompositeSqlGateway({
    dbx: makeDbx({ failConnections: true }),
    sls: makeSls({ failConnections: true }),
    dms: makeDms({ failConnections: true }),
  })
  await assert.rejects(() => none.listConnections(signal()), error => error instanceof GatewayError && error.message === 'dbx')

  const dbx = makeDbx()
  const sls = makeSls()
  const dms = makeDms()
  const gw = new CompositeSqlGateway({ dbx, sls, dms })
  const tableRef = { schema: null, table: 'orders', qualified: 'orders' }

  await gw.listDatabases('dms:inst-1:mysql', signal())
  await gw.execute({ sql: 'SELECT 1', connectionId: 'dms:inst-1:mysql', database: 'app_db', maxRows: 10 }, signal())
  await gw.listTables({ connectionId: 'dms:inst-1:mysql', database: 'app_db' }, signal())
  await gw.describeTable({ connectionId: 'dms:inst-1:mysql', database: 'app_db', table: tableRef }, signal())
  const ddl = await gw.readTableDdl({ connectionId: 'dms:inst-1:mysql', database: 'app_db', table: tableRef }, signal())
  assert.deepEqual(ddl, { text: 'CREATE TABLE t (id INT)', truncated: false })
  assert.deepEqual(dms.calls, [
    'listDatabases:dms:inst-1:mysql',
    'execute:dms:inst-1:mysql',
    'listTables:dms:inst-1:mysql',
    'describeTable:dms:inst-1:mysql',
    'readTableDdl:dms:inst-1:mysql',
  ])
  assert.deepEqual(dbx.calls, [])
  assert.deepEqual(sls.calls, [])

  await assert.rejects(
    () => gw.executeAndShow({ sql: 'SELECT 1', connectionId: 'dms:inst-1:mysql', database: 'app_db' }, signal()),
    error => error instanceof GatewayError && error.code === 'tool-unavailable' && error.message === 'dbx',
  )
  await assert.rejects(
    () => gw.openTable({ connectionId: 'dms:inst-1:mysql', database: 'app_db', table: tableRef }, signal()),
    error => error instanceof GatewayError && error.code === 'tool-unavailable' && error.message === 'dbx',
  )

  const disabledDms = new CompositeSqlGateway({ dbx, sls, dms: null })
  await assert.rejects(
    () => disabledDms.execute({ sql: 'SELECT 1', connectionId: 'dms:inst-1:mysql', database: 'app_db', maxRows: 10 }, signal()),
    error => error instanceof GatewayError && error.code === 'tool-unavailable' && error.message === 'dms',
  )
})

test('listConnectionsDetailed surfaces partial-gateway auth-required warnings without blocking healthy targets', async () => {
  const failingDms = {
    async listConnections() {
      throw new GatewayError('auth-required', 'DMS login required')
    },
    async listDatabases() { return [] },
    async execute() { throw new GatewayError('auth-required', 'DMS login required') },
    async listTables() { return [] },
    async describeTable() { return [] },
    async readTableDdl() { return null },
  }
  const gw = new CompositeSqlGateway({ dbx: makeDbx(), sls: null, dms: failingDms })
  const detailed = await gw.listConnectionsDetailed(signal())
  assert.deepEqual(detailed.targets, [dbxTarget])
  assert.deepEqual(detailed.warnings, [
    { source: 'dms', code: 'auth-required', detail: 'DMS login required' },
  ])
  assert.deepEqual(await gw.listConnections(signal()), [dbxTarget])

  const dbxOnly = makeDbx()
  const single = new CompositeSqlGateway({ dbx: dbxOnly, sls: null, dms: null })
  assert.deepEqual(await single.listConnectionsDetailed(signal()), { targets: [dbxTarget], warnings: [] })
  assert.deepEqual(dbxOnly.calls, ['listConnections'])
})
