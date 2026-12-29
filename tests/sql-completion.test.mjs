import assert from 'node:assert/strict'
import { test } from 'node:test'
import { bareTable, resolveQualifier, statementAt, tableBindings } from '../lib/domain/sql-completion.js'

test('tables and their aliases are read from FROM and JOIN', () => {
  const sql = 'SELECT a.id FROM orders a JOIN app_db.business AS b ON b.id = a.business_id WHERE a.x = 1'
  assert.deepEqual(tableBindings(sql), [
    { table: 'orders', alias: 'a' },
    { table: 'app_db.business', alias: 'b' },
  ])
})

test('a keyword after the table is not an alias', () => {
  assert.deepEqual(tableBindings('SELECT * FROM orders WHERE id = 1'), [
    { table: 'orders', alias: null },
  ])
})

test('comma joins bind every table in the FROM list', () => {
  const found = tableBindings('SELECT * FROM t1 x, t2 y WHERE x.id = y.id')
  assert.deepEqual(found, [{ table: 't1', alias: 'x' }, { table: 't2', alias: 'y' }])
})

test('table names inside strings and comments are ignored', () => {
  assert.deepEqual(tableBindings("SELECT 'from nope' FROM real_t -- join fake f"), [{ table: 'real_t', alias: null }])
})

test('a qualifier resolves through an alias first, then the table name', () => {
  const bindings = [{ table: 'app_db.orders', alias: 'a' }, { table: 'business', alias: null }]
  assert.equal(resolveQualifier('A', bindings), 'app_db.orders')
  assert.equal(resolveQualifier('business', bindings), 'business')
  assert.equal(resolveQualifier('orders', bindings), 'app_db.orders')
  assert.equal(resolveQualifier('zzz', bindings), null)
})

test('the statement under the caret is the one between semicolons', () => {
  const doc = 'SELECT 1;\nSELECT * FROM t WHERE ;\nSELECT 3'
  assert.equal(statementAt(doc, doc.indexOf('WHERE')).trim(), 'SELECT * FROM t WHERE')
  assert.equal(statementAt(doc, doc.length).trim(), 'SELECT 3')
  assert.equal(bareTable('app_db.t'), 't')
})
