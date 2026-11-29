import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  buildPushdownSql,
  canPushdownSelect,
  identifierQuoteForEngine,
  quoteIdentifier,
  quoteTableName,
  sqlLiteral,
} from '../lib/domain/sql-pushdown.js'

test('identifier quoting respects engine family and escapes embedded quotes', () => {
  assert.equal(identifierQuoteForEngine('mysql'), 'backtick')
  assert.equal(identifierQuoteForEngine('starrocks'), 'backtick')
  assert.equal(identifierQuoteForEngine('postgresql'), 'double')
  assert.equal(identifierQuoteForEngine('sqlite'), 'double')
  assert.equal(quoteIdentifier('a`b', 'backtick'), '`a``b`')
  assert.equal(quoteIdentifier('a"b', 'double'), '"a""b"')
  assert.equal(quoteTableName('analytics.events', 'backtick'), '`analytics`.`events`')
  assert.equal(quoteTableName('public.orders', 'double'), '"public"."orders"')
})

test('sqlLiteral formats NULL, bare numbers, and escaped strings', () => {
  assert.equal(sqlLiteral('anything', true), 'NULL')
  assert.equal(sqlLiteral('42.5', false, true), '42.5')
  assert.equal(sqlLiteral('not-a-num', false, true), "'not-a-num'")
  assert.equal(sqlLiteral("o'clock", false), "'o''clock'")
})

test('canPushdownSelect allows single SELECT/WITH and rejects writes, multi-statement, or FOR UPDATE', () => {
  assert.equal(canPushdownSelect('SELECT * FROM users;'), true)
  assert.equal(canPushdownSelect('WITH cte AS (SELECT 1) SELECT * FROM cte'), true)
  assert.equal(canPushdownSelect('SHOW TABLES'), false)
  assert.equal(canPushdownSelect('DELETE FROM users WHERE id = 1'), false)
  assert.equal(canPushdownSelect('SELECT 1; SELECT 2'), false)
  assert.equal(canPushdownSelect('SELECT * FROM users FOR UPDATE'), false)
})

test('buildPushdownSql wraps SELECT with WHERE (AND/OR), ORDER BY, LIMIT, OFFSET', () => {
  const sql = buildPushdownSql('SELECT id, status, amount FROM orders;', {
    filters: [
      { column: 'status', operator: 'contains', value: 'paid_100%' },
      { column: 'amount', operator: 'gte', value: '50', numeric: true },
      { column: 'tag', operator: 'is_null' },
    ],
    logic: 'and',
    sorts: [
      { column: 'amount', direction: 'desc' },
      { column: 'id', direction: 'asc' },
    ],
    limit: 100,
    offset: 200,
    quote: 'backtick',
  })
  assert.equal(sql, [
    'SELECT * FROM (',
    'SELECT id, status, amount FROM orders',
    ') AS _dsb_q',
    "WHERE `status` LIKE '%paid\\_100\\%%' AND `amount` >= 50 AND `tag` IS NULL",
    'ORDER BY `amount` DESC, `id` ASC',
    'LIMIT 100 OFFSET 200',
  ].join('\n'))
})

test('buildPushdownSql handles distinct values including NULL, BETWEEN, IN, OR logic, and Postgres regex', () => {
  const sql = buildPushdownSql('SELECT * FROM events', {
    filters: [
      { column: 'kind', operator: 'in', values: ['click', null] },
      { column: 'score', operator: 'between', value: '10', valueTo: '20', numeric: true },
      { column: 'code', operator: 'regex', value: '^ERR_' },
    ],
    logic: 'or',
    sorts: [],
    limit: 50,
    quote: 'double',
  })
  assert.equal(sql, [
    'SELECT * FROM (',
    'SELECT * FROM events',
    ') AS _dsb_q',
    `WHERE ("kind" IN ('click') OR "kind" IS NULL) OR "score" BETWEEN 10 AND 20 OR "code" ~ '^ERR_'`,
    'LIMIT 50',
  ].join('\n'))
})
