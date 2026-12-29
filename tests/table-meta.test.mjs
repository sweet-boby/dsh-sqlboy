import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseTableList } from '../lib/domain/table-meta.js'

test('a bullet list becomes table facts, comment and kind included', () => {
  const text = [
    'Tables in app_db:',
    '- orders (BASE TABLE) -- 订单表',
    '- v_account (VIEW) -- 账户视图',
    '- plain_table',
    '',
  ].join('\n')
  assert.deepEqual(parseTableList(text), [
    { name: 'orders', kind: 'BASE TABLE', comment: '订单表' },
    { name: 'v_account', kind: 'VIEW', comment: '账户视图' },
    { name: 'plain_table', kind: '', comment: '' },
  ])
})

test('text with no table lines parses to nothing', () => {
  assert.deepEqual(parseTableList(''), [])
  assert.deepEqual(parseTableList('No tables found in this database.'), [])
})

test('a dashed comment keeps its own dashes', () => {
  assert.deepEqual(parseTableList('- t1 (BASE TABLE) -- a -- b'), [
    { name: 't1', kind: 'BASE TABLE', comment: 'a -- b' },
  ])
})
