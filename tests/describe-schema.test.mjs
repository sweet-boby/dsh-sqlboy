import assert from 'node:assert/strict'
import { test } from 'node:test'
import { GatewayError } from '../lib/application/ports.js'
import { DescribeSchema } from '../lib/application/describe-schema.js'

const signal = () => new AbortController().signal
const column = (name, table) => ({ name, type: 'int(11)', nullable: false, defaultValue: null, comment: '', primaryKey: false, table })

test('an empty table list asks for the database listing', async () => {
  const seen = []
  const gateway = { async listTables(command) { seen.push(command); return [{ name: 't1', kind: '', comment: '' }] } }
  const outcome = await new DescribeSchema(gateway, { enabled: true, maxTables: 8 })
    .run({ connectionId: 'c1', database: 'genesis', tables: [] }, signal())
  assert.deepEqual(outcome.tables, [{ name: 't1', kind: '', comment: '' }])
  assert.deepEqual(seen, [{ connectionId: 'c1', database: 'genesis' }])
})

test('named tables are described once each, failures reported verbatim', async () => {
  const gateway = {
    async describeTable({ table }) {
      if (table.table === 'missing') throw new GatewayError('gateway-error', "Table 'missing' doesn't exist")
      return [column('id', table.qualified)]
    },
  }
  const outcome = await new DescribeSchema(gateway, { enabled: true, maxTables: 8 })
    .run({ connectionId: 'c1', database: null, tables: ['a', 'A', 'missing'] }, signal())
  assert.deepEqual(outcome.columns.map(c => c.name), ['id'])
  assert.deepEqual(outcome.failures, ["missing: Table 'missing' doesn't exist"])
})

test('a disabled catalog never reaches the gateway', async () => {
  const gateway = { async listTables() { throw new Error('called') } }
  const outcome = await new DescribeSchema(gateway, { enabled: false, maxTables: 8 })
    .run({ connectionId: 'c1', database: null, tables: [] }, signal())
  assert.deepEqual(outcome, { tables: [], columns: [], failures: [] })
})
