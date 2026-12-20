import assert from 'node:assert/strict'
import { test } from 'node:test'
import { GatewayError } from '../lib/application/ports.js'
import { CompositeSqlGateway } from '../lib/infrastructure/composite-sql-gateway.js'

const signal = () => new AbortController().signal

const dbxTarget = { id: 'mysql-1', name: 'Test DB', type: 'mysql', host: '127.0.0.1', port: '3306', database: null }
const slsTarget = { id: 'sls:cn-beijing:proj', name: 'proj', type: 'sls', host: 'cn-beijing', port: null, database: null }

function makeDbx(overrides = {}) {
  const calls = []
  return {
    calls,
    async listConnections() {
      calls.push('listConnections')
      if (overrides.failConnections) throw new GatewayError('tool-unavailable', 'dbx')
      return [dbxTarget]
    },
    async listDatabases(id) { calls.push('listDatabases:' + id); return ['genesis'] },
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
  await gw.execute({ sql: 'SELECT 1', connectionId: 'mysql-1', database: 'genesis', maxRows: 10 }, signal())
  await gw.executeAndShow({ sql: 'SELECT 1', connectionId: 'mysql-1', database: 'genesis' }, signal())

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
