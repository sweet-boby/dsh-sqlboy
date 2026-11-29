import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  formatColumnInList,
  formatCsv,
  formatInsert,
  formatJson,
  formatMarkdown,
  formatRowInsert,
  formatRowJson,
  formatTsv,
  formatValues,
  toRecords,
} from '../lib/client/format.js'

/** A result set shaped like the one the gateway hands the panel. */
const RESULT = {
  columns: ['id', 'tag', 'note'],
  rows: [
    [{ text: '1', isNull: false }, { text: 'a|b', isNull: false }, { text: null, isNull: true }],
    [{ text: '2', isNull: false }, { text: '', isNull: false }, { text: 'x\ty', isNull: false }],
  ],
  rowCount: 2,
  affectedRows: null,
  truncated: false,
  ragged: false,
  truncatedCells: 0,
  messages: [],
  elapsedMs: 1,
}

test('records key cells by column and keep NULL as null', () => {
  const records = toRecords(RESULT)
  assert.deepEqual(records[0], { id: '1', tag: 'a|b', note: null })
  assert.equal(records[1].note, 'x\ty')
})

test('a row wider than the header keeps its extra value', () => {
  const ragged = { ...RESULT, rows: [[{ text: '1', isNull: false }, { text: 'a', isNull: false }, { text: 'b', isNull: false }, { text: 'stray', isNull: false }]] }
  const records = toRecords(ragged)
  assert.equal(records[0].column_4, 'stray')
})

test('TSV writes NULL for a null cell and folds tabs out of values', () => {
  assert.equal(formatTsv(RESULT), 'id\ttag\tnote\n1\ta|b\tNULL\n2\t\tx y')
})

test('Markdown escapes pipes so the table survives a reply', () => {
  const markdown = formatMarkdown(RESULT)
  assert.equal(markdown.split('\n')[0], '| id | tag | note |')
  assert.equal(markdown.split('\n')[1], '| --- | --- | --- |')
  assert.equal(markdown.split('\n')[2], '| 1 | a\\|b | NULL |')
})

test('VALUES tuples quote strings and leave NULL bare', () => {
  const quoted = { ...RESULT, rows: [[{ text: "it's", isNull: false }, { text: 'x', isNull: false }, { text: null, isNull: true }]] }
  assert.equal(formatValues(quoted), "('it''s', 'x', NULL)")
})

test('JSON keeps column order and nullness', () => {
  const parsed = JSON.parse(formatJson(RESULT))
  assert.deepEqual(Object.keys(parsed[0]), ['id', 'tag', 'note'])
  assert.equal(parsed[0].note, null)
})

test('CSV writes RFC 4180 escaping with optional UTF-8 BOM and empty field for NULL', () => {
  const special = {
    ...RESULT,
    rows: [[{ text: '1', isNull: false }, { text: 'a,"b"\nc', isNull: false }, { text: null, isNull: true }]],
  }
  const csv = formatCsv(special, true)
  assert.equal(csv.startsWith('\uFEFF'), true)
  assert.equal(csv.slice(1), 'id,tag,note\r\n1,"a,""b""\nc",')
})

test('SQL INSERT and row-level copy helpers quote identifiers and values safely', () => {
  const sql = formatInsert(RESULT, 'analytics.events', 'backtick')
  assert.equal(
    sql,
    [
      "INSERT INTO `analytics`.`events` (`id`, `tag`, `note`) VALUES ('1', 'a|b', NULL);",
      "INSERT INTO `analytics`.`events` (`id`, `tag`, `note`) VALUES ('2', '', 'x\ty');",
    ].join('\n'),
  )
  const rowJson = JSON.parse(formatRowJson(RESULT.columns, RESULT.rows[0]))
  assert.deepEqual(rowJson, { id: '1', tag: 'a|b', note: null })
  assert.equal(
    formatRowInsert(RESULT.columns, RESULT.rows[0], 'events'),
    "INSERT INTO `events` (`id`, `tag`, `note`) VALUES ('1', 'a|b', NULL);",
  )
  assert.equal(
    formatColumnInList(RESULT.rows.map(row => row[0]), true),
    'IN (1, 2)',
  )
  assert.equal(
    formatColumnInList(RESULT.rows.map(row => row[1])),
    "IN ('a|b', '')",
  )
})
