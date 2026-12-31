import assert from 'node:assert/strict'
import { test } from 'node:test'
import { DescribeColumns } from '../lib/application/describe-columns.js'
import { GatewayError } from '../lib/application/ports.js'

const column = (name, table = 'app_db.t') => ({
  name,
  type: 'varchar(50)',
  nullable: false,
  defaultValue: null,
  comment: name + ' comment',
  primaryKey: false,
  table,
})

const signal = () => new AbortController().signal

/** A catalog that answers by table name and records what it was asked. */
function fakeGateway(answer) {
  const asked = []
  return {
    asked,
    async describeTable(command) {
      asked.push(command)
      return answer(command)
    },
  }
}

const policy = { enabled: true, maxTables: 4 }

test('every table the statement names is described, in statement order', async () => {
  const gateway = fakeGateway(command => [column(command.table.table + '_a')])
  const outcome = await new DescribeColumns(gateway, policy).run(
    { sql: 'SELECT * FROM a JOIN b ON a.id = b.id', connectionId: 'c1', database: 'app_db' },
    signal(),
  )
  assert.deepEqual(gateway.asked.map(command => command.table.table), ['a', 'b'])
  assert.deepEqual(outcome.columns.map(entry => entry.name), ['a_a', 'b_a'])
  assert.equal(outcome.attempted, 2)
  assert.deepEqual(outcome.failures, [])
})

test('two tables sharing a column name preserve both entries in statement order', async () => {
  const gateway = fakeGateway(command => [column('id', command.table.qualified)])
  const outcome = await new DescribeColumns(gateway, policy).run(
    { sql: 'SELECT * FROM a JOIN b ON a.id = b.id', connectionId: 'c1', database: null },
    signal(),
  )
  assert.equal(outcome.columns.length, 2)
  assert.equal(outcome.columns[0].table, 'a')
  assert.equal(outcome.columns[1].table, 'b')
})

test('a table the catalog cannot answer costs nothing', async () => {
  const gateway = {
    async describeTable(command) {
      if (command.table.table === 'ghost') throw new GatewayError('gateway-error', "Table 'ghost' doesn't exist")
      return [column('id', command.table.qualified)]
    },
  }
  const outcome = await new DescribeColumns(gateway, policy).run(
    { sql: 'SELECT * FROM ghost JOIN b ON 1 = 1', connectionId: 'c1', database: null },
    signal(),
  )
  assert.deepEqual(outcome.columns.map(entry => entry.name), ['id'])
  // The failure is reported, not swallowed: a header without a type has a reason.
  assert.equal(outcome.failures.length, 1)
  assert.match(outcome.failures[0], /ghost.*doesn't exist/u)
})

test('a table the catalog knows nothing about is reported as such', async () => {
  const gateway = fakeGateway(() => [])
  const outcome = await new DescribeColumns(gateway, policy).run(
    { sql: 'SELECT * FROM orders', connectionId: 'c1', database: 'app_db' },
    signal(),
  )
  assert.deepEqual(outcome.columns, [])
  assert.equal(outcome.attempted, 1)
  assert.match(outcome.failures[0], /orders: no such table/u)
})

test('a disabled policy and a statement with no table both stay offline', async () => {
  const gateway = fakeGateway(() => [])
  const off = await new DescribeColumns(gateway, { enabled: false, maxTables: 4 }).run(
    { sql: 'SELECT * FROM a', connectionId: 'c1', database: null },
    signal(),
  )
  const none = await new DescribeColumns(gateway, policy).run(
    { sql: 'SELECT 1', connectionId: 'c1', database: null },
    signal(),
  )
  assert.deepEqual(off.columns, [])
  assert.deepEqual(none.columns, [])
  assert.equal(off.attempted, 0)
  assert.equal(none.attempted, 0)
  assert.equal(gateway.asked.length, 0)
})

test('the table ceiling bounds how many lookups a wide join costs', async () => {
  const gateway = fakeGateway(command => [column(command.table.table)])
  await new DescribeColumns(gateway, { enabled: true, maxTables: 1 }).run(
    { sql: 'SELECT * FROM a JOIN b ON 1 = 1 JOIN c ON 1 = 1', connectionId: 'c1', database: null },
    signal(),
  )
  assert.equal(gateway.asked.length, 1)
})

test('cancellation stops before the next lookup', async () => {
  const controller = new AbortController()
  const gateway = {
    async describeTable() {
      controller.abort()
      return [column('id')]
    },
  }
  const outcome = await new DescribeColumns(gateway, policy).run(
    { sql: 'SELECT * FROM a JOIN b ON 1 = 1', connectionId: 'c1', database: null },
    controller.signal,
  )
  assert.equal(outcome.columns.length, 1)
})

test('SLS connections describe the selected logstore instead of extracting SQL table names', async () => {
  const gateway = fakeGateway(command => [column('content', command.table.qualified)])
  const outcome = await new DescribeColumns(gateway, policy).run(
    { sql: '* | select count(*) as cnt', connectionId: 'sls:cn-beijing:proj', database: 'app-logs' },
    signal(),
  )
  assert.deepEqual(gateway.asked.map(c => c.table.table), ['app-logs'])
  assert.equal(outcome.attempted, 1)
  assert.equal(outcome.columns[0].name, 'content')
})
