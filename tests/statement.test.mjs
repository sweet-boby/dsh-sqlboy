import assert from 'node:assert/strict'
import { test } from 'node:test'
import { classifySql, countStatements, isReadOnlyKind, stripComments } from '../lib/domain/statement.js'
import { isSqlLanguage, looksLikeSql, normalizeSql } from '../lib/domain/sql-source.js'

test('classifies read statements', () => {
  for (const sql of ['SELECT * FROM t', '  with x as (select 1) select * from x', 'SHOW TABLES', 'EXPLAIN SELECT 1']) {
    assert.equal(classifySql(sql).kind, 'read', sql)
  }
})

test('classifies writes and DDL', () => {
  assert.equal(classifySql('UPDATE t SET a = 1').kind, 'write')
  assert.equal(classifySql('DELETE FROM t').kind, 'write')
  assert.equal(classifySql('DROP TABLE t').kind, 'ddl')
  assert.equal(classifySql('CREATE TABLE t (id int)').kind, 'ddl')
  assert.equal(classifySql('WITH x AS (SELECT 1) INSERT INTO t SELECT * FROM x').kind, 'write')
})

test('comment lines do not decide the class', () => {
  assert.equal(classifySql('-- write later\nSELECT 1').kind, 'read')
  assert.equal(classifySql('/* note */ DELETE FROM t').kind, 'write')
})

test('string literals do not decide the class or the statement count', () => {
  assert.equal(stripComments("SELECT 'a -- b'").includes('--'), true)
  assert.equal(countStatements("SELECT ';'; SELECT 2"), 2)
  assert.equal(countStatements('SELECT 1;'), 1)
  assert.equal(countStatements('SELECT 1'), 1)
})

test('read-only gate accepts only reads', () => {
  assert.equal(isReadOnlyKind('read'), true)
  for (const kind of ['write', 'ddl', 'session', 'unknown']) assert.equal(isReadOnlyKind(kind), false)
})

test('fence labels name SQL', () => {
  assert.equal(isSqlLanguage('SQL'), true)
  assert.equal(isSqlLanguage(' mysql '), true)
  assert.equal(isSqlLanguage('python'), false)
  assert.equal(isSqlLanguage(undefined), false)
})

test('content sniffing keeps prose out', () => {
  assert.equal(looksLikeSql('SELECT id, name FROM users WHERE id = 1'), true)
  assert.equal(looksLikeSql('Select the option below to continue.'), false)
  assert.equal(looksLikeSql('const x = 1'), false)
  assert.equal(looksLikeSql('   '), false)
})

test('normalization trims blank edges and folds CRLF', () => {
  assert.equal(normalizeSql('\n\nSELECT 1\r\n\n'), 'SELECT 1')
})
