import assert from 'node:assert/strict'
import { test } from 'node:test'
import { extractTableRefs, parseReference } from '../lib/domain/sql-table.js'

const names = sql => extractTableRefs(sql).map(ref => ref.qualified)

test('FROM, JOIN, UPDATE and INTO name the tables a statement touches', () => {
  assert.deepEqual(names('SELECT * FROM media_ad_account'), ['media_ad_account'])
  assert.deepEqual(
    names('SELECT * FROM a JOIN b ON a.id = b.id'),
    ['a', 'b'],
  )
  assert.deepEqual(names('UPDATE t SET a = 1'), ['t'])
  assert.deepEqual(names('INSERT INTO t (a) VALUES (1)'), ['t'])
})

test('a qualified reference keeps its schema and a bare one does not', () => {
  const [ref] = extractTableRefs('SELECT * FROM genesis.media_ad_account')
  assert.deepEqual(ref, { schema: 'genesis', table: 'media_ad_account', qualified: 'genesis.media_ad_account' })
  assert.equal(extractTableRefs('SELECT * FROM t')[0].schema, null)
})

test('quoting in any dialect is dropped', () => {
  assert.deepEqual(names('SELECT * FROM `genesis`.`t`'), ['genesis.t'])
  assert.deepEqual(names('SELECT * FROM "genesis"."t"'), ['genesis.t'])
  assert.deepEqual(names('SELECT * FROM [dbo].[t]'), ['dbo.t'])
})

test('a derived table and a table function name no table', () => {
  assert.deepEqual(names('SELECT * FROM (SELECT 1) x'), [])
  assert.deepEqual(names('SELECT * FROM generate_series(1, 10)'), [])
})

test('a table named in a comment or a string literal is not a reference', () => {
  assert.deepEqual(names("-- FROM ghost\nSELECT * FROM t"), ['t'])
  assert.deepEqual(names("SELECT * FROM t WHERE note = 'FROM ghost'"), ['t'])
})

test('repeats collapse and the limit holds', () => {
  assert.deepEqual(names('SELECT * FROM a JOIN a ON 1 = 1'), ['a'])
  assert.equal(extractTableRefs('SELECT * FROM a JOIN b ON 1=1 JOIN c ON 1=1', 2).length, 2)
  assert.deepEqual(extractTableRefs('SELECT * FROM a', 0), [])
})

test('a token that cannot be an identifier is refused', () => {
  assert.equal(parseReference('where'), null)
  assert.equal(parseReference('a.b.c'), null)
  assert.equal(parseReference(''), null)
  assert.equal(parseReference('1'), null)
})
