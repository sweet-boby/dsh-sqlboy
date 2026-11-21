import assert from 'node:assert/strict'
import { test } from 'node:test'
import { GatewayError } from '../lib/application/ports.js'
import { DbxSqlGateway, parseColumns, parseTableDdl } from '../lib/infrastructure/dbx/dbx-sql-gateway.js'

const RESULT_TEXT = [
  '| id | tag |',
  '|---|---|',
  '| 1 | NULL |',
  '(1 rows, 12ms)',
].join('\n')

/** A fake invoker that records every call and answers from one function. */
function fakeInvoker(answer) {
  const calls = []
  return {
    calls,
    async call(request) {
      calls.push(request)
      return answer(request)
    },
  }
}

const signal = () => new AbortController().signal

test('tool names carry the MCP namespace', async () => {
  const invoker = fakeInvoker(() => ({ ok: true, text: RESULT_TEXT }))
  const gateway = new DbxSqlGateway({ invoker, serverName: 'dbx' })
  await gateway.execute({ sql: 'SELECT 1', connectionId: 'c1', database: null, maxRows: 100 }, signal())
  assert.equal(invoker.calls[0].name, 'mcp__dbx__dbx_execute_query')
})

test('the database argument is omitted when no database is chosen', async () => {
  const invoker = fakeInvoker(() => ({ ok: true, text: RESULT_TEXT }))
  const gateway = new DbxSqlGateway({ invoker, serverName: 'dbx' })
  await gateway.execute({ sql: 'SELECT 1', connectionId: 'c1', database: null, maxRows: 100 }, signal())
  const args = invoker.calls[0].arguments
  assert.equal('database' in args, false)
  assert.equal(args.connection_id, 'c1')
  assert.equal(args.max_rows, 100)
  assert.equal(args.cell_char_limit, 4000)
})

test('a chosen database travels as its own argument', async () => {
  const invoker = fakeInvoker(() => ({ ok: true, text: RESULT_TEXT }))
  const gateway = new DbxSqlGateway({ invoker, serverName: 'dbx' })
  await gateway.execute({ sql: 'SELECT 1', connectionId: 'c1', database: 'genesis', maxRows: 10 }, signal())
  assert.equal(invoker.calls[0].arguments.database, 'genesis')
})

test('a parsed result becomes the gateway result, flags included', async () => {
  const text = [
    '| n | pipe |',
    '|---|---|',
    '| NULL | a|b |',
    '(1 rows, 5ms)',
  ].join('\n')
  const invoker = fakeInvoker(() => ({ ok: true, text }))
  const gateway = new DbxSqlGateway({ invoker, serverName: 'dbx' })
  const result = await gateway.execute({ sql: 'SELECT 1', connectionId: 'c1', database: null, maxRows: 100 }, signal())
  assert.deepEqual(result.columns, ['n', 'pipe'])
  assert.equal(result.rowCount, 1)
  assert.equal(result.rows[0][0].isNull, true)
  assert.equal(result.ragged, true)
  assert.equal(result.truncatedCells, 0)
  assert.equal(result.truncated, false)
})

test('hitting the row ceiling marks the result truncated', async () => {
  const invoker = fakeInvoker(() => ({ ok: true, text: RESULT_TEXT }))
  const gateway = new DbxSqlGateway({ invoker, serverName: 'dbx' })
  const result = await gateway.execute({ sql: 'SELECT 1', connectionId: 'c1', database: null, maxRows: 1 }, signal())
  assert.equal(result.truncated, true)
})

test('connections decode from their table, empty metadata becoming null', async () => {
  const text = [
    '| id | name | type | host | port | database |',
    '|---|---|---|---|---|---|',
    '| c1 | 开发库 | mysql | rm-x.rds.aliyuncs.com | 3306 |  |',
    '(1 rows, 3ms)',
  ].join('\n')
  const invoker = fakeInvoker(() => ({ ok: true, text }))
  const gateway = new DbxSqlGateway({ invoker, serverName: 'dbx' })
  const targets = await gateway.listConnections(signal())
  assert.equal(targets.length, 1)
  assert.equal(targets[0].id, 'c1')
  assert.equal(targets[0].name, '开发库')
  assert.equal(targets[0].host, 'rm-x.rds.aliyuncs.com')
  assert.equal(targets[0].port, '3306')
  assert.equal(targets[0].database, null)
})

test('databases decode from the name column', async () => {
  const text = [
    '| database |',
    '|---|',
    '| genesis |',
    '| nova |',
    '(2 rows, 3ms)',
  ].join('\n')
  const invoker = fakeInvoker(() => ({ ok: true, text }))
  const gateway = new DbxSqlGateway({ invoker, serverName: 'dbx' })
  assert.deepEqual(await gateway.listDatabases('c1', signal()), ['genesis', 'nova'])
})

test('an invoker failure keeps its code and verbatim detail', async () => {
  const invoker = fakeInvoker(() => ({ ok: false, code: 'gateway-error', detail: 'connection closed' }))
  const gateway = new DbxSqlGateway({ invoker, serverName: 'dbx' })
  await assert.rejects(
    gateway.execute({ sql: 'SELECT 1', connectionId: 'c1', database: null, maxRows: 100 }, signal()),
    (error) => {
      assert.ok(error instanceof GatewayError)
      assert.equal(error.code, 'gateway-error')
      assert.equal(error.message, 'connection closed')
      return true
    },
  )
})

test('a statement with no rows answers with its affected count', async () => {
  const invoker = fakeInvoker(() => ({ ok: true, text: 'Query executed. 7 rows affected' }))
  const gateway = new DbxSqlGateway({ invoker, serverName: 'dbx' })
  const result = await gateway.execute({ sql: 'UPDATE t SET a = 1', connectionId: 'c1', database: null, maxRows: 1 }, signal())
  assert.deepEqual(result.columns, [])
  assert.equal(result.affectedRows, 7)
  assert.equal(result.truncated, false)
})

test('a database list rendered as bullets still decodes', async () => {
  const invoker = fakeInvoker(() => ({ ok: true, text: '连接 c1 上的库：\n- genesis\n- nova' }))
  const gateway = new DbxSqlGateway({ invoker, serverName: 'dbx' })
  assert.deepEqual(await gateway.listDatabases('c1', signal()), ['连接 c1 上的库：', 'genesis', 'nova'].slice(1))
})

// The real shape dbx_describe_table answers with.
const DESCRIBE_TEXT = [
  '| Column | Type | Nullable | Default | Comment |',
  '| --- | --- | --- | --- | --- |',
  '| id (PK) | bigint(20) | NO |  | 主键ID |',
  '| account_id | varchar(50) | NO |  | 广告账户id |',
  '| extra | json | YES |  | 额外信息 |',
  '(3 rows, 18ms)',
].join('\n')

test('describing a table asks the catalog for the bare name and its schema', async () => {
  const invoker = fakeInvoker(() => ({ ok: true, text: DESCRIBE_TEXT }))
  const gateway = new DbxSqlGateway({ invoker, serverName: 'dbx' })
  await gateway.describeTable(
    { connectionId: 'c1', database: 'nova', table: { schema: 'genesis', table: 'media_ad_account', qualified: 'genesis.media_ad_account' } },
    signal(),
  )
  assert.equal(invoker.calls[0].name, 'mcp__dbx__dbx_describe_table')
  assert.deepEqual(invoker.calls[0].arguments, { connection_id: 'c1', table: 'media_ad_account', database: 'genesis' })
})

test('an unqualified table falls back to the database the run used', async () => {
  const invoker = fakeInvoker(() => ({ ok: true, text: DESCRIBE_TEXT }))
  const gateway = new DbxSqlGateway({ invoker, serverName: 'dbx' })
  await gateway.describeTable(
    { connectionId: 'c1', database: 'genesis', table: { schema: null, table: 'media_ad_account', qualified: 'media_ad_account' } },
    signal(),
  )
  assert.equal(invoker.calls[0].arguments.database, 'genesis')
})

test('a described table becomes column facts, primary key and nullability included', async () => {
  const invoker = fakeInvoker(() => ({ ok: true, text: DESCRIBE_TEXT }))
  const gateway = new DbxSqlGateway({ invoker, serverName: 'dbx' })
  const columns = await gateway.describeTable(
    { connectionId: 'c1', database: null, table: { schema: null, table: 't', qualified: 'genesis.t' } },
    signal(),
  )
  assert.deepEqual(columns[0], {
    name: 'id',
    type: 'bigint(20)',
    nullable: false,
    defaultValue: null,
    comment: '主键ID',
    primaryKey: true,
    table: 'genesis.t',
  })
  assert.equal(columns[1].nullable, false)
  assert.equal(columns[1].primaryKey, false)
  assert.equal(columns[2].nullable, true)
})

test('a response with no column list describes nothing', async () => {
  assert.deepEqual(parseColumns(null, 't'), [])
  assert.deepEqual(parseColumns({ header: ['Column'], rows: [], rowCount: 0, serverMs: null, ragged: false, truncatedCells: 0, affectedRows: null, messages: [] }, 't'), [])
})

test('listing without a connection id never calls the database', async () => {
  const invoker = fakeInvoker(() => ({ ok: true, text: '' }))
  const gateway = new DbxSqlGateway({ invoker, serverName: 'dbx' })
  assert.deepEqual(await gateway.listDatabases('', signal()), [])
  assert.equal(invoker.calls.length, 0)
})

const CREATE_RESULT = [
  '| Table | Create Table |', '|---|---|',
  "| events | CREATE TABLE `events` (", "  `tag` varchar(40) DEFAULT 'a|b'", ') ENGINE=InnoDB |', '(1 rows, 12ms)',
].join('\n')

test('table DDL preserves newlines and literal pipes and labels a capped response', () => {
  assert.deepEqual(parseTableDdl(CREATE_RESULT), { text: "CREATE TABLE `events` (\n  `tag` varchar(40) DEFAULT 'a|b'\n) ENGINE=InnoDB", truncated: false })
  assert.equal(parseTableDdl(CREATE_RESULT.replace('ENGINE=InnoDB', 'ENGINE [chars 0..4000; next cell_char_offset=4000]')).truncated, true)
  assert.equal(parseTableDdl(RESULT_TEXT), null)
})

test('table DDL uses a fixed read-only command on the original connection and qualified database', async () => {
  const invoker = fakeInvoker(request => ({ ok: true, text: request.name.endsWith('list_connections')
    ? '| id | name | type |\n|---|---|---|\n| c1 | Test | mysql |\n| c2 | Other | postgres |' : CREATE_RESULT }))
  const gateway = new DbxSqlGateway({ invoker, serverName: 'dbx' })
  const table = { table: 'events', schema: 'analytics', qualified: 'analytics.events' }
  await gateway.readTableDdl({ connectionId: 'c1', database: 'default', table }, signal())
  assert.deepEqual(invoker.calls[1].arguments, {
    connection_id: 'c1', database: 'analytics', sql: 'SHOW CREATE TABLE `events`', max_rows: 1, cell_char_limit: 4000,
  })
  assert.equal(await gateway.readTableDdl({ connectionId: 'c2', database: null, table }, signal()), null)
  assert.equal(invoker.calls.length, 3)
})
