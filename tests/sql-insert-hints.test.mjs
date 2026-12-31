import assert from 'node:assert/strict'
import { test } from 'node:test'
import { extractInsertColumnHints } from '../lib/domain/sql-insert-hints.js'

function hintSummary(sql, options) {
  return extractInsertColumnHints(sql, options).map(hint => ({
    label: hint.label,
    at: sql.slice(hint.pos, hint.pos + 12),
    row: hint.rowIndex,
    idx: hint.index,
    overflow: hint.overflow,
  }))
}

test('extracts column hints for multi-row INSERT with backticks, functions, and escaped strings', () => {
  const sql = [
    'INSERT INTO `app`.`upload_account`',
    '  (`company`, `account_id`, `status`, `remark`, `created_at`)',
    'VALUES',
    "  ('Acme, (North)', '1001', 1, 'it\\'s ''ok''', UNIX_TIMESTAMP()),",
    "  ('Beta', '1002', 0, COALESCE('a', 'b'), UNIX_TIMESTAMP());",
  ].join('\n')

  const hints = extractInsertColumnHints(sql)
  assert.equal(hints.length, 10)
  assert.deepEqual(
    hints.slice(0, 5).map(h => [h.label, h.rowIndex, h.index, h.overflow, sql.slice(h.pos, h.pos + 5)]),
    [
      ['company', 0, 0, false, "'Acme"],
      ['account_id', 0, 1, false, "'1001"],
      ['status', 0, 2, false, '1, \'i'],
      ['remark', 0, 3, false, "'it\\'"],
      ['created_at', 0, 4, false, 'UNIX_'],
    ],
  )
  assert.deepEqual(
    hints.slice(5).map(h => [h.label, h.rowIndex, h.index, sql.slice(h.pos, h.pos + 5)]),
    [
      ['company', 1, 0, "'Beta"],
      ['account_id', 1, 1, "'1002"],
      ['status', 1, 2, '0, CO'],
      ['remark', 1, 3, 'COALE'],
      ['created_at', 1, 4, 'UNIX_'],
    ],
  )
})

test('supports REPLACE, modifiers, PARTITION, double-quoted/bracket ids, VALUE, and MySQL 8 ROW()', () => {
  const sql1 = 'INSERT IGNORE INTO "logs" PARTITION (p1) ("id", "msg") VALUE (42, \'hi\') ON DUPLICATE KEY UPDATE msg = \'x\';'
  assert.deepEqual(hintSummary(sql1).map(h => h.label), ['id', 'msg'])

  const sql2 = 'REPLACE INTO [dbo].[items] ([a], [b]) VALUES ROW(1, 2), ROW(3, 4) RETURNING *;'
  assert.deepEqual(
    hintSummary(sql2).map(h => [h.label, h.row, h.idx]),
    [
      ['a', 0, 0],
      ['b', 0, 1],
      ['a', 1, 0],
      ['b', 1, 1],
    ],
  )

  const sql3 = 'INSERT OVERWRITE TABLE analytics.events (dt, uid) VALUES (\'2026-12-31\', 9);'
  assert.deepEqual(hintSummary(sql3).map(h => h.label), ['dt', 'uid'])
})

test('handles comments, multi-statement scripts, incomplete typing tuples, and trailing commas', () => {
  const sql = [
    'SELECT id FROM users WHERE id = 1;',
    '-- comment with VALUES (fake)',
    'INSERT INTO items (name, qty) /* inline */ VALUES',
    "  ('apple', 3),",
    "  ('pear', ",
  ].join('\n')

  const hints = extractInsertColumnHints(sql)
  assert.deepEqual(
    hints.map(h => [h.label, h.rowIndex, h.index]),
    [
      ['name', 0, 0],
      ['qty', 0, 1],
      ['name', 1, 0],
    ],
  )
})

test('marks overflow values clearly when a tuple provides more values than columns', () => {
  const sql = 'INSERT INTO t (a, b) VALUES (1, 2, 3, 4);'
  const hints = extractInsertColumnHints(sql)
  assert.deepEqual(
    hints.map(h => [h.label, h.overflow]),
    [
      ['a', false],
      ['b', false],
      ['! #3', true],
      ['! #4', true],
    ],
  )
})

test('ignores INSERT/REPLACE function calls and INSERT ... SELECT statements', () => {
  const sql = [
    "SELECT INSERT('abcdef', 2, 3, 'XYZ'), REPLACE('foo', 'o', 'a') FROM dual;",
    'INSERT INTO archive (id, name) SELECT id, name FROM users;',
    'INSERT INTO settings SET k = 1, v = 2;',
  ].join('\n')
  assert.deepEqual(extractInsertColumnHints(sql), [])
})

test('resolves columns via resolveColumns callback for column-less INSERT statements', () => {
  const sql = "INSERT INTO `app`.`t` VALUES (10, 'hello');"
  assert.deepEqual(extractInsertColumnHints(sql), [])

  const seen = []
  const hints = extractInsertColumnHints(sql, {
    resolveColumns: table => {
      seen.push(table)
      return ['id', 'label']
    },
  })
  assert.deepEqual(seen, ['app.t'])
  assert.deepEqual(hints.map(h => h.label), ['id', 'label'])
})
