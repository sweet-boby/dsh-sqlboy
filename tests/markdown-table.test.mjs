import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  columnIndex, parseServerMessages, parseToolText, readRowTally, splitTableLine,
} from '../lib/infrastructure/dbx/markdown-table.js'

// Captured verbatim from dbx_execute_query. Note the three wire facts these
// fixtures pin: the tally is "(4 rows, 2546ms)", a cell holding '|' is written
// back unescaped, and an empty cell stays empty rather than becoming NULL.
const REAL_RESULT = [
  '| id | account_id | business_id | admin_id | delivery_strategy_id | tag |',
  '|---|---|---|---|---|---|',
  '| 521384 | 1864042636816523 | 15 | 73 | 0 | 拉数据勿用 |',
  '| 605550 | 1868131678130248 | 15 | 77 | 2044 |  |',
  '| 742231 | 1880352930997287 | 15 | 0 | 0 |  |',
  '| 749847 | 1880095366377044 | 15 | 73 | 0 |  |',
  '(4 rows, 2546ms)',
].join('\n')

// Captured verbatim from a query that returned NULL, a pipe inside a cell, a
// newline inside a cell, and a cell longer than the 200-character window.
const EDGE_RESULT = [
  '| n | pipe | nl | long_cell | one |',
  '|---|---|---|---|---|',
  '| NULL | a|b | x',
  'y | ' + 'z'.repeat(200) + ' [chars 0..200; next cell_char_offset=200] | 1 |',
  '(1 rows, 590ms)',
].join('\n')

test('reads the row tally and the server time together', () => {
  assert.deepEqual(readRowTally(['| a |', '(1 rows, 590ms)']), { rowCount: 1, serverMs: 590 })
  assert.deepEqual(readRowTally(['(12 rows, 34ms)']), { rowCount: 12, serverMs: 34 })
  assert.equal(readRowTally(['no tally here']), null)
})

test('decodes a real result: columns, cells, row count, server time', () => {
  const table = parseToolText(REAL_RESULT)
  assert.ok(table !== null)
  assert.deepEqual(table.header, ['id', 'account_id', 'business_id', 'admin_id', 'delivery_strategy_id', 'tag'])
  assert.equal(table.rows.length, 4)
  assert.equal(table.rowCount, 4)
  assert.equal(table.serverMs, 2546)
  assert.equal(table.ragged, false)
  assert.equal(table.truncatedCells, 0)

  const first = table.rows[0]
  assert.equal(first[0].text, '521384')
  assert.equal(first[0].isNull, false)
  assert.equal(first[5].text, '拉数据勿用')

  // An empty cell is an empty string, not SQL NULL.
  assert.equal(table.rows[1][5].text, '')
  assert.equal(table.rows[1][5].isNull, false)
})

test('a NULL cell decodes as null', () => {
  const table = parseToolText(EDGE_RESULT)
  assert.ok(table !== null)
  assert.equal(table.rows[0][0].isNull, true)
  assert.equal(table.rows[0][0].text, 'NULL')
})

test('a newline inside a cell keeps the row together', () => {
  const table = parseToolText(EDGE_RESULT)
  assert.ok(table !== null)
  assert.equal(table.rows.length, 1)
  // 'a|b' consumed two cells, so the newline cell lands at index 3.
  assert.equal(table.rows[0][3].text, 'x\ny')
})

test('a pipe inside a cell widens the row and flags the table ragged', () => {
  const table = parseToolText(EDGE_RESULT)
  assert.ok(table !== null)
  assert.equal(table.header.length, 5)
  assert.equal(table.rows[0].length, 6)
  assert.equal(table.ragged, true)
  assert.equal(table.rows[0][1].text, 'a')
  assert.equal(table.rows[0][2].text, 'b')
})

test('a transport-truncated cell loses only the marker, not the text', () => {
  const table = parseToolText(EDGE_RESULT)
  assert.ok(table !== null)
  assert.equal(table.truncatedCells, 1)
  const long = table.rows[0][4].text
  assert.equal(long.length, 200)
  assert.equal(long, 'z'.repeat(200))
})

test('the DBX row-cap footer does not add a cell to the last row', () => {
  const table = parseToolText([
    '| id | tail |',
    '|---|---|',
    '| 1 | NULL |',
    '| 2 | 0 |',
    '... (showing 2 rows; the 2-row cap was reached — the result may be truncated)',
    '(2 rows, 843ms)',
  ].join('\n'))
  assert.deepEqual(table.rows.map(row => row.map(cell => cell.text)), [['1', 'NULL'], ['2', '0']])
  assert.equal(table.ragged, false)
  assert.equal(table.rowCount, 2)
})

test('footer-like text inside a multiline cell stays in that cell', () => {
  const notice = '... (showing 2 rows; the 2-row cap was reached — the result may be truncated)'
  const table = parseToolText(['| id | note |', '|---|---|', '| 1 | begin', notice, 'end |', '(1 rows, 5ms)'].join('\n'))
  assert.equal(table.rows[0][1].text, ['begin', notice, 'end'].join('\n'))
})

test('server messages are collected from the tail', () => {
  const text = REAL_RESULT + '\n\nServer messages:\n- 1265 Data truncated\n- note two'
  assert.deepEqual(parseServerMessages(text), ['1265 Data truncated', 'note two'])
  assert.deepEqual(parseToolText(text).messages, ['1265 Data truncated', 'note two'])
  assert.deepEqual(parseServerMessages(REAL_RESULT), [])
})

test('a statement with no result set reports affected rows', () => {
  const table = parseToolText('Query executed. 3 rows affected')
  assert.ok(table !== null)
  assert.deepEqual(table.header, [])
  assert.equal(table.affectedRows, 3)
  assert.equal(table.rowCount, 0)
})

test('text with no table and no tally decodes to nothing', () => {
  assert.equal(parseToolText('nothing here'), null)
})

test('escaped pipes still decode when a server escapes them', () => {
  assert.deepEqual(splitTableLine('| a\\|b | c |'), ['a|b', 'c'])
})

test('column lookup is case-insensitive', () => {
  assert.equal(columnIndex(['ID', 'Name'], 'name'), 1)
  assert.equal(columnIndex(['ID'], 'missing'), -1)
})
