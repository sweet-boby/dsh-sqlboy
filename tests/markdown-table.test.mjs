import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  columnIndex, parseMarkdownTable, parseRowCount, parseServerMessages, splitTableLine,
} from '../lib/infrastructure/dbx/markdown-table.js'

/** The exact text dbx-mcp produces for a two-row result (see format_query_result). */
const RESULT_TEXT = [
  '| id | name | note |',
  '| --- | --- | --- |',
  '| 1 | a\\|b | NULL |',
  '| 2 | line one line two | ok |',
  '',
  '2 row(s)',
].join('\n')

test('parses the DBX result table', () => {
  const table = parseMarkdownTable(RESULT_TEXT)
  assert.deepEqual(table.header, ['id', 'name', 'note'])
  assert.equal(table.rows.length, 2)
  assert.deepEqual(table.rows[0], ['1', 'a|b', 'NULL'])
  assert.deepEqual(table.rows[1], ['2', 'line one line two', 'ok'])
})

test('reads the row tally and messages', () => {
  assert.equal(parseRowCount(RESULT_TEXT), 2)
  assert.equal(parseRowCount('Query executed. 3 row(s) affected.'), null)
  const withMessages = RESULT_TEXT + '\n\nServer messages:\n- 1265 Data truncated\n- note two'
  assert.deepEqual(parseServerMessages(withMessages), ['1265 Data truncated', 'note two'])
  assert.deepEqual(parseServerMessages(RESULT_TEXT), [])
})

test('ignores escaped pipes when splitting', () => {
  assert.deepEqual(splitTableLine('| a \\| b | c |'), ['a | b', 'c'])
})

test('finds a column case-insensitively', () => {
  const table = parseMarkdownTable(RESULT_TEXT)
  assert.equal(columnIndex(table.header, 'name'), 1)
  assert.equal(columnIndex(table.header, 'missing'), -1)
})

test('a response without a table yields null', () => {
  assert.equal(parseMarkdownTable('Query executed. 4 row(s) affected.'), null)
})
