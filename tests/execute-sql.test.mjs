import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ExecuteSql } from '../lib/application/execute-sql.js'
import { GatewayError } from '../lib/application/ports.js'

const POLICY = { readOnly: true, maxRows: 100, maxRowsCeiling: 1000, maxStatements: 1 }

/** A gateway that records what it was asked and answers with one row. */
function fakeGateway(overrides = {}) {
  const calls = []
  return {
    calls,
    async execute(command) {
      calls.push(command)
      if (overrides.fail === true) throw new GatewayError('gateway-error', 'boom')
      return {
        columns: ['a'], rows: [[{ text: '1', isNull: false }]], rowCount: 1,
        affectedRows: null, truncated: false, messages: [],
      }
    },
    async listConnections() { return [] },
    async listDatabases() { return [] },
  }
}

test('runs a read statement and stamps elapsed time', async () => {
  const gateway = fakeGateway()
  const outcome = await new ExecuteSql(gateway, POLICY).run(
    { sql: 'SELECT 1', connectionId: 'c1', database: null, maxRows: null }, new AbortController().signal,
  )
  assert.equal(outcome.ok, true)
  assert.equal(outcome.result.rowCount, 1)
  assert.equal(typeof outcome.result.elapsedMs, 'number')
  assert.equal(gateway.calls[0].maxRows, 100)
  assert.equal(gateway.calls[0].database, null)
})

test('refuses writes and DDL under readOnly', async () => {
  const gateway = fakeGateway()
  const run = new ExecuteSql(gateway, POLICY)
  for (const sql of ['DELETE FROM t', 'DROP TABLE t', 'SET autocommit = 0']) {
    const outcome = await run.run({ sql, connectionId: 'c1', database: null, maxRows: null }, new AbortController().signal)
    assert.equal(outcome.ok, false)
    assert.equal(outcome.failure.code, 'read-only-blocked')
  }
  assert.equal(gateway.calls.length, 0)
})

test('refuses an empty block and a statement batch', async () => {
  const gateway = fakeGateway()
  const run = new ExecuteSql(gateway, POLICY)
  const empty = await run.run({ sql: '   ', connectionId: 'c1', database: null, maxRows: null }, new AbortController().signal)
  assert.equal(empty.ok, false)
  assert.equal(empty.failure.code, 'empty-sql')
  const batch = await run.run(
    { sql: 'SELECT 1; SELECT 2', connectionId: 'c1', database: null, maxRows: null }, new AbortController().signal,
  )
  assert.equal(batch.ok, false)
  assert.equal(batch.failure.code, 'too-many-statements')
})

test('clamps the requested row ceiling', async () => {
  const gateway = fakeGateway()
  const run = new ExecuteSql(gateway, POLICY)
  await run.run({ sql: 'SELECT 1', connectionId: 'c1', database: null, maxRows: 50_000 }, new AbortController().signal)
  assert.equal(gateway.calls[0].maxRows, 1000)
  await run.run({ sql: 'SELECT 1', connectionId: 'c1', database: null, maxRows: 0 }, new AbortController().signal)
  assert.equal(gateway.calls[1].maxRows, 1)
})

test('maps a gateway failure onto a classified outcome', async () => {
  const outcome = await new ExecuteSql(fakeGateway({ fail: true }), POLICY).run(
    { sql: 'SELECT 1', connectionId: 'c1', database: null, maxRows: null }, new AbortController().signal,
  )
  assert.equal(outcome.ok, false)
  assert.equal(outcome.failure.code, 'gateway-error')
  assert.equal(outcome.failure.detail, 'boom')
})

test('allows SLS search, SPL, and scan-mode SQL under readOnly and forwards SLS options', async () => {
  const gateway = fakeGateway()
  const run = new ExecuteSql(gateway, POLICY)
  const outcome = await run.run({
    sql: '-- project: p\n* | set session mode=scan; SELECT count(*) as c',
    connectionId: 'sls:cn-beijing:p',
    database: 'app-logs',
    maxRows: 50,
    timeRange: 'last_6h',
    topic: 'api',
    powerSql: true,
  }, new AbortController().signal)
  assert.equal(outcome.ok, true)
  assert.equal(gateway.calls[0].timeRange, 'last_6h')
  assert.equal(gateway.calls[0].topic, 'api')
  assert.equal(gateway.calls[0].powerSql, true)

  const commentOnly = await run.run({
    sql: '-- only a directive',
    connectionId: 'sls:cn-beijing:p',
    database: 'app-logs',
    maxRows: 50,
  }, new AbortController().signal)
  assert.equal(commentOnly.ok, false)
  assert.equal(commentOnly.failure.code, 'empty-sql')
})

test('locks DMS connections to read-only single statements even when global readOnly is false', async () => {
  const gateway = fakeGateway()
  const policy = { readOnly: false, maxRows: 100, maxRowsCeiling: 1000, maxStatements: 5 }
  const run = new ExecuteSql(gateway, policy)

  for (const sql of ['DELETE FROM orders', 'DROP TABLE orders', 'SET autocommit = 0', '/* unknown */ FOOBAR']) {
    const outcome = await run.run(
      { sql, connectionId: 'dms:inst-1:mysql', database: 'app_db', maxRows: null },
      new AbortController().signal,
    )
    assert.equal(outcome.ok, false)
    assert.equal(outcome.failure.code, 'read-only-blocked')
  }

  const batch = await run.run(
    { sql: 'SELECT 1; SELECT 2', connectionId: 'dms:inst-1:mysql', database: 'app_db', maxRows: null },
    new AbortController().signal,
  )
  assert.equal(batch.ok, false)
  assert.equal(batch.failure.code, 'too-many-statements')

  const allowed = await run.run(
    { sql: 'SELECT 1', connectionId: 'dms:inst-1:mysql', database: 'app_db', maxRows: null },
    new AbortController().signal,
  )
  assert.equal(allowed.ok, true)
  assert.equal(gateway.calls.length, 1)

  const dmsWritable = new ExecuteSql(gateway, { ...policy, dmsReadOnly: false })
  const writeOutcome = await dmsWritable.run(
    { sql: 'UPDATE orders SET status = 1 WHERE id = 1', connectionId: 'dms:inst-1:mysql', database: 'app_db', maxRows: null },
    new AbortController().signal,
  )
  assert.equal(writeOutcome.ok, true)
  assert.equal(gateway.calls.length, 2)
})
