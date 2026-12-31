import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mergeColumnMeta } from '../lib/domain/column-meta.js'

test('mergeColumnMeta enriches inline WS META entries with catalog type, comment, keys, defaults, and extra', () => {
  const inline = [
    { name: 'id', type: 'BIGINT', nullable: false, defaultValue: null, comment: '', primaryKey: false, table: 'orders' },
    { name: 'total_cnt', type: 'BIGINT', nullable: true, defaultValue: null, comment: '', primaryKey: false, table: '' },
    { name: 'user_name', type: 'VARCHAR', nullable: false, defaultValue: null, comment: '', primaryKey: false, table: 'orders', sourceColumn: 'name' },
  ]
  const catalog = [
    { name: 'id', type: 'bigint(20)', nullable: false, defaultValue: null, comment: '主键ID', primaryKey: true, table: 'app.orders', key: 'PRI', extra: 'auto_increment' },
    { name: 'name', type: 'varchar(128)', nullable: false, defaultValue: '', comment: '用户姓名', primaryKey: false, table: 'app.orders', key: 'UNI', collation: 'utf8mb4_0900_ai_ci' },
    { name: 'unused', type: 'int', nullable: true, defaultValue: '0', comment: '未查字段', primaryKey: false, table: 'app.orders' },
  ]

  const merged = mergeColumnMeta(inline, catalog)
  assert.deepEqual(merged, [
    {
      name: 'id',
      type: 'bigint(20)',
      nullable: false,
      defaultValue: null,
      comment: '主键ID',
      primaryKey: true,
      table: 'app.orders',
      key: 'PRI',
      extra: 'auto_increment',
    },
    inline[1],
    {
      name: 'user_name',
      type: 'varchar(128)',
      nullable: false,
      defaultValue: '',
      comment: '用户姓名',
      primaryKey: false,
      table: 'app.orders',
      key: 'UNI',
      collation: 'utf8mb4_0900_ai_ci',
      sourceColumn: 'name',
    },
    catalog[2],
  ])
})

test('mergeColumnMeta disambiguates duplicate column names across joined tables', () => {
  const inline = [
    { name: 'status', type: 'TINYINT', nullable: false, defaultValue: null, comment: '', primaryKey: false, table: 't_order' },
    { name: 'status', type: 'TINYINT', nullable: false, defaultValue: null, comment: '', primaryKey: false, table: 't_task' },
  ]
  const catalog = [
    { name: 'status', type: 'tinyint', nullable: false, defaultValue: '0', comment: '任务状态', primaryKey: false, table: 'app.t_task', key: 'MUL' },
    { name: 'status', type: 'tinyint unsigned', nullable: false, defaultValue: '1', comment: '订单状态', primaryKey: false, table: 'app.t_order', key: 'MUL' },
  ]
  const merged = mergeColumnMeta(inline, catalog)
  assert.equal(merged.length, 2)
  assert.equal(merged[0].comment, '订单状态')
  assert.equal(merged[0].type, 'tinyint unsigned')
  assert.equal(merged[1].comment, '任务状态')
  assert.equal(merged[1].defaultValue, '0')
})
