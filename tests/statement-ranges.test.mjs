import assert from 'node:assert/strict'
import { test } from 'node:test'
import { statementForSelection, statementRanges } from '../lib/domain/statement-ranges.js'

const source = "-- first; comment\nSELECT 'a;b' AS x;\n\n/* next; comment */\nSELECT `a;b` FROM example\nWHERE id = 1;"

test('markers start on executable text and the run retains the exact statement', () => {
  const ranges = statementRanges(source)
  assert.equal(ranges.length, 2)
  assert.deepEqual(ranges.map(range => source.slice(range.start, range.start + 6)), ['SELECT', 'SELECT'])
  assert.deepEqual(ranges.map(range => source.slice(range.from, range.to)), [
    "-- first; comment\nSELECT 'a;b' AS x;",
    '/* next; comment */\nSELECT `a;b` FROM example\nWHERE id = 1;',
  ])
})

test('a partial selection resolves the whole statement, but a cross-statement selection does not', () => {
  const ranges = statementRanges(source)
  const where = source.indexOf('WHERE')
  assert.equal(statementForSelection(ranges, where, where + 2), ranges[1])
  assert.equal(statementForSelection(ranges, source.indexOf('a;b'), where + 2), null)
  assert.equal(statementForSelection(ranges, ranges[0].to, ranges[1].start), null)
})

test('a single query without a trailing semicolon has one executable target', () => {
  const sql = '-- report\nSELECT id\nFROM example'
  assert.deepEqual(statementRanges(sql), [{ from: 0, start: sql.indexOf('SELECT'), to: sql.length }])
})

test('same-line statements stay separate and comment-only tails get no marker', () => {
  const sql = "SELECT 'a'';b'; SELECT 2; -- trailing; comment"
  const ranges = statementRanges(sql)
  assert.deepEqual(ranges.map(range => sql.slice(range.start, range.to)), ["SELECT 'a'';b';", 'SELECT 2;'])
})

test('ambiguous or incomplete scripts get no per-statement execution targets', () => {
  for (const sql of [
    "SELECT 1; SELECT 'unfinished",
    'SELECT 1; DELIMITER $$\nCREATE PROCEDURE p() BEGIN SELECT 1; END $$',
    'SELECT 1;\nGO\nSELECT 2;',
    'SELECT $$a;b$$; SELECT 1;',
    'SELECT 1; /*! SELECT 2 */;',
    'SELECT 1; CREATE TRIGGER t AFTER INSERT ON q BEGIN SELECT 2; END;',
  ]) assert.equal(statementRanges(sql), null, sql)
})
