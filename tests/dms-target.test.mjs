import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  DMS_CONNECTION_PREFIX,
  DmsQueryError,
  decodeDmsConnectionId,
  encodeDmsConnectionId,
  extractDmsDirective,
  isDmsConnectionId,
  isProdEnvType,
  parseDmsDescribeRows,
  parseDmsMyDatabases,
  parseDmsPrecheck,
  parseDmsShowCreateRows,
  parseDmsTableMap,
  parseDmsWsResult,
} from '../lib/domain/dms-target.js'
import { MAX_TABLES } from '../lib/domain/table-meta.js'

test('connection id helpers encode, recognize, and decode DMS targets', () => {
  assert.equal(DMS_CONNECTION_PREFIX, 'dms:')
  const id = encodeDmsConnectionId('100042', 'adb_mysql')
  assert.equal(id, 'dms:100042:adb_mysql')
  assert.equal(isDmsConnectionId(id), true)
  assert.deepEqual(decodeDmsConnectionId(id), { instanceId: '100042', dbType: 'adb_mysql' })

  assert.equal(isDmsConnectionId('sls:cn-beijing:proj'), false)
  assert.equal(isDmsConnectionId('mysql-local'), false)
  assert.equal(decodeDmsConnectionId('mysql-local'), null)
  assert.equal(decodeDmsConnectionId('dms:no-separator'), null)
  assert.equal(decodeDmsConnectionId('dms::mysql'), null)
  assert.equal(decodeDmsConnectionId('dms:100042:  '), null)
  assert.equal(decodeDmsConnectionId('dms:100042:mysql:extra'), null)
})

test('isProdEnvType recognizes product and prod case-insensitively', () => {
  for (const env of ['product', 'PRODUCT', 'prod', 'Prod', ' product ']) {
    assert.equal(isProdEnvType(env), true, env)
  }
  for (const env of ['dev', 'test', 'pre', 'staging', '', null, undefined]) {
    assert.equal(isProdEnvType(env), false, String(env))
  }
})

test('extractDmsDirective reads leading comments and stops at SQL body', () => {
  assert.deepEqual(extractDmsDirective([
    '',
    '-- explanatory note',
    '-- dms: analytics-prod',
    '# database = reporting',
    'SELECT 1',
    '-- dms: ignored-after-sql',
    '-- database: ignored-db',
  ].join('\n')), { target: 'analytics-prod', database: 'reporting' })

  assert.deepEqual(extractDmsDirective('-- env: prod\r\n-- DB: orders\r\nSELECT * FROM t'), {
    target: 'prod',
    database: 'orders',
  })

  assert.deepEqual(extractDmsDirective('-- env: prod\n-- dms: primary-mysql\nSELECT 1'), {
    target: 'primary-mysql',
    database: null,
  })

  assert.deepEqual(extractDmsDirective('SELECT 1'), { target: null, database: null })
  assert.deepEqual(extractDmsDirective(''), { target: null, database: null })
})

test('parseDmsMyDatabases filters query permission, deduplicates by dbId, and normalizes fields', () => {
  const raw = JSON.stringify({
    root: [
      {
        dbId: 101,
        instanceId: 500,
        alias: 'orders-prod',
        schemaName: 'orders',
        dbType: 'MySQL',
        envType: 'product',
        host: 'db.example.internal',
        port: 3306,
        idc: 'cn-beijing',
        catalogName: 'def',
        permTypeList: ['1', '2'],
      },
      {
        // Duplicate dbId should be ignored.
        dbId: '101',
        instanceId: 500,
        alias: 'duplicate',
        schemaName: 'orders',
        dbType: 'mysql',
        envType: 'product',
        permTypeList: ['1'],
      },
      {
        // Export-only permission ('2') lacks query permission ('1').
        dbId: 102,
        instanceId: 500,
        alias: 'no-query',
        schemaName: 'audit',
        dbType: 'mysql',
        envType: 'product',
        permTypeList: ['2'],
      },
      {
        // Legacy singular permType === '1' with instanceAlias fallback.
        dbId: 103,
        instanceId: 501,
        instanceAlias: 'warehouse-prod',
        schemaName: 'analytics',
        dbType: 'starrocks',
        envType: 'prod',
        regionId: 'cn-hangzhou',
        permType: 1,
      },
      {
        // Missing schemaName should be skipped.
        dbId: 104,
        instanceId: 501,
        permType: '1',
      },
    ],
  })

  assert.deepEqual(parseDmsMyDatabases(raw), [
    {
      dbId: '101',
      instanceId: '500',
      alias: 'orders-prod',
      schemaName: 'orders',
      dbType: 'mysql',
      envType: 'product',
      host: 'db.example.internal',
      port: '3306',
      idc: 'cn-beijing',
      catalogName: 'def',
      permTypes: ['1', '2'],
    },
    {
      dbId: '103',
      instanceId: '501',
      alias: 'warehouse-prod',
      schemaName: 'analytics',
      dbType: 'starrocks',
      envType: 'prod',
      host: null,
      port: null,
      idc: 'cn-hangzhou',
      catalogName: null,
      permTypes: ['1'],
    },
  ])

  assert.deepEqual(parseDmsMyDatabases(JSON.stringify({ root: null })), [])
  assert.throws(() => parseDmsMyDatabases('not json'), DmsQueryError)
})

test('parseDmsTableMap extracts table names and comments up to MAX_TABLES', () => {
  const raw = JSON.stringify({
    root: {
      users: { ___cm__comment: ' user accounts ' },
      orders: {},
      logs: null,
      '   ': { ___cm__comment: 'skip blank' },
    },
  })
  assert.deepEqual(parseDmsTableMap(raw), [
    { name: 'users', comment: 'user accounts', kind: '' },
    { name: 'orders', comment: '', kind: '' },
    { name: 'logs', comment: '', kind: '' },
  ])
  assert.deepEqual(parseDmsTableMap(JSON.stringify({ root: null })), [])
  assert.deepEqual(parseDmsTableMap(JSON.stringify({ root: [] })), [])

  const huge = {}
  for (let i = 0; i < MAX_TABLES + 10; i += 1) {
    huge['t_' + i] = {}
  }
  assert.equal(parseDmsTableMap(JSON.stringify({ root: huge })).length, MAX_TABLES)
})

test('parseDmsPrecheck supports both envelopes, authorization failure, review block, and row limits', () => {
  const authorized = parseDmsPrecheck(JSON.stringify({
    data: {
      Data: {
        AuthorizationResult: { Authorized: true },
        SqlReviewResult: { ReviewBlock: false },
        Attributes: { ResultSetMaxReturnRow: 200 },
        SqlInfoList: [{ SqlType: 'select' }],
      },
    },
  }))
  assert.deepEqual(authorized, {
    authorized: true,
    reviewBlock: false,
    maxReturnRow: 200,
    sqlTypes: ['SELECT'],
    errorMessage: null,
  })

  const nested = parseDmsPrecheck(JSON.stringify({
    data: {
      '0': {
        data: {
          Data: {
            AuthorizationResult: { Authorized: true },
            SqlReviewResult: { ReviewBlock: true, Message: 'DDL blocked by rule' },
            Attributes: { ResultSetMaxReturnRow: '50' },
            SqlInfoList: [{ SqlType: 'alter' }],
          },
        },
      },
    },
  }))
  assert.deepEqual(nested, {
    authorized: true,
    reviewBlock: true,
    maxReturnRow: 50,
    sqlTypes: ['ALTER'],
    errorMessage: 'DDL blocked by rule',
  })

  const unauthorized = parseDmsPrecheck(JSON.stringify({
    data: {
      Data: {
        AuthorizationResult: { Authorized: false, Reason: 'No query permission' },
        SqlReviewResult: { ReviewBlock: false },
        Attributes: { ResultSetMaxReturnRow: 0 },
        SqlInfoList: [{ SqlType: 'SELECT' }],
      },
    },
  }))
  assert.deepEqual(unauthorized, {
    authorized: false,
    reviewBlock: false,
    maxReturnRow: null,
    sqlTypes: ['SELECT'],
    errorMessage: 'No query permission',
  })

  // Missing AuthorizationResult fails closed.
  const missingAuth = parseDmsPrecheck(JSON.stringify({
    data: { Data: { SqlReviewResult: { ReviewBlock: false } } },
  }))
  assert.equal(missingAuth.authorized, false)

  const topLevelError = parseDmsPrecheck(JSON.stringify({
    success: false,
    message: 'Session expired',
  }))
  assert.deepEqual(topLevelError, {
    authorized: false,
    reviewBlock: false,
    maxReturnRow: null,
    sqlTypes: [],
    errorMessage: 'Session expired',
  })

  assert.throws(() => parseDmsPrecheck('{bad'), DmsQueryError)
})

test('parseDmsWsResult converts cells, columnMeta, truncation, and errors accurately', () => {
  const result = parseDmsWsResult([
    {
      type: 'META',
      columnMetas: [
        { columnLabel: 'id', columnName: 'user_id', columnTypeName: 'BIGINT', nullable: false, tableName: 'users' },
        { columnName: 'empty_str', columnTypeName: 'VARCHAR', nullable: true },
        { columnLabel: 'missing_val', columnTypeName: 'VARCHAR' },
        { columnLabel: 'flag', columnTypeName: 'BOOLEAN' },
        { columnLabel: 'payload', columnTypeName: 'JSON' },
      ],
    },
    {
      type: 'ROWS',
      rows: [
        [1, '', null, true, { ok: 1 }],
        [2, 'hi', undefined, false, [1, 2]],
      ],
    },
    {
      type: 'EOF',
      attributes: { TotalRowCount: 2, AffectedRows: 0 },
      message: 'done',
      lastResult: true,
    },
  ], 100, 200)

  assert.deepEqual(result.columns, ['id', 'empty_str', 'missing_val', 'flag', 'payload'])
  assert.deepEqual(result.rows, [
    [
      { text: '1', isNull: false },
      { text: '', isNull: false },
      { text: 'NULL', isNull: true },
      { text: 'true', isNull: false },
      { text: '{"ok":1}', isNull: false },
    ],
    [
      { text: '2', isNull: false },
      { text: 'hi', isNull: false },
      { text: 'NULL', isNull: true },
      { text: 'false', isNull: false },
      { text: '[1,2]', isNull: false },
    ],
  ])
  assert.equal(result.rowCount, 2)
  assert.equal(result.affectedRows, 0)
  assert.equal(result.truncated, false)
  assert.equal(result.ragged, false)
  assert.equal(result.truncatedCells, 0)
  assert.deepEqual(result.messages, ['done'])
  assert.deepEqual(result.columnMeta, [
    { name: 'id', type: 'BIGINT', nullable: false, defaultValue: null, comment: '', primaryKey: false, table: 'users', sourceColumn: 'user_id' },
    { name: 'empty_str', type: 'VARCHAR', nullable: true, defaultValue: null, comment: '', primaryKey: false, table: '' },
    { name: 'missing_val', type: 'VARCHAR', nullable: null, defaultValue: null, comment: '', primaryKey: false, table: '' },
    { name: 'flag', type: 'BOOLEAN', nullable: null, defaultValue: null, comment: '', primaryKey: false, table: '' },
    { name: 'payload', type: 'JSON', nullable: null, defaultValue: null, comment: '', primaryKey: false, table: '' },
  ])
})

test('parseDmsWsResult detects truncation from maxReturnRow, maxRows, and TotalRowCount', () => {
  const byTotal = parseDmsWsResult([
    { type: 'META', columnMetas: [{ columnLabel: 'id' }] },
    { type: 'ROWS', rows: [[1], [2]] },
    { type: 'EOF', attributes: { TotalRowCount: 200 } },
  ], 500, 200)
  assert.equal(byTotal.truncated, true)

  const byRowLength = parseDmsWsResult([
    { type: 'META', columnMetas: [{ columnLabel: 'id' }] },
    { type: 'ROWS', rows: Array.from({ length: 200 }, (_, i) => [i]) },
    { type: 'EOF' },
  ], 500, 200)
  assert.equal(byRowLength.truncated, true)
  assert.equal(byRowLength.rowCount, 200)

  const byMaxRows = parseDmsWsResult([
    { type: 'META', columnMetas: [{ columnLabel: 'id' }] },
    { type: 'ROWS', rows: [[1], [2], [3]] },
    { type: 'EOF' },
  ], 2, 200)
  assert.equal(byMaxRows.truncated, true)
  assert.equal(byMaxRows.rowCount, 2)

  const raggedResult = parseDmsWsResult([
    { type: 'META', columnMetas: [{ columnLabel: 'a' }, { columnLabel: 'b' }] },
    { type: 'ROWS', rows: [[1]] },
    { type: 'EOF' },
  ], 100, null)
  assert.equal(raggedResult.ragged, true)

  const emptyResult = parseDmsWsResult([{ type: 'EOF' }], 100, 200)
  assert.equal(emptyResult.rowCount, 0)
  assert.equal(emptyResult.truncated, false)
  assert.equal('columnMeta' in emptyResult, false)
})

test('parseDmsWsResult throws DmsQueryError with gateway-error or permission-denied', () => {
  assert.throws(
    () => parseDmsWsResult([{ type: 'ERROR', message: 'Syntax error near FROM' }], 100, 200),
    err => err instanceof DmsQueryError && err.code === 'gateway-error' && err.message === 'Syntax error near FROM',
  )
  assert.throws(
    () => parseDmsWsResult([{ type: 'ERROR', message: '该账号无权限访问此表' }], 100, 200),
    err => err instanceof DmsQueryError && err.code === 'permission-denied',
  )
  assert.throws(
    () => parseDmsWsResult([{ type: 'ERROR', message: 'Unauthorized access to schema' }], 100, 200),
    err => err instanceof DmsQueryError && err.code === 'permission-denied',
  )
})

test('parseDmsDescribeRows parses full column metadata including key, extra, collation, and StarRocks YES', () => {
  const describeResult = parseDmsWsResult([
    {
      type: 'META',
      columnMetas: [
        { columnLabel: 'Field' },
        { columnLabel: 'Type' },
        { columnLabel: 'Collation' },
        { columnLabel: 'Null' },
        { columnLabel: 'Key' },
        { columnLabel: 'Default' },
        { columnLabel: 'Extra' },
        { columnLabel: 'Comment' },
      ],
    },
    {
      type: 'ROWS',
      rows: [
        ['id', 'bigint(20)', null, 'NO', 'PRI', null, 'auto_increment', 'primary key'],
        ['name', 'varchar(64)', 'utf8mb4_0900_ai_ci', 'YES', 'UNI', '', '', null],
        ['status', 'tinyint(4)', 'NULL', 'NO', 'MUL', '0', '', 'row state'],
        ['sr_pk', 'varchar(32)', '', 'NO', 'YES', null, '', 'starrocks pk'],
        [null, 'int', null, 'YES', '', null, '', 'skip'],
      ],
    },
    { type: 'EOF' },
  ], 500, null)

  assert.deepEqual(parseDmsDescribeRows(describeResult, 'users'), [
    { name: 'id', type: 'bigint(20)', nullable: false, defaultValue: null, comment: 'primary key', primaryKey: true, table: 'users', key: 'PRI', extra: 'auto_increment' },
    { name: 'name', type: 'varchar(64)', nullable: true, defaultValue: '', comment: '', primaryKey: false, table: 'users', key: 'UNI', collation: 'utf8mb4_0900_ai_ci' },
    { name: 'status', type: 'tinyint(4)', nullable: false, defaultValue: '0', comment: 'row state', primaryKey: false, table: 'users', key: 'MUL' },
    { name: 'sr_pk', type: 'varchar(32)', nullable: false, defaultValue: null, comment: 'starrocks pk', primaryKey: true, table: 'users', key: 'YES' },
  ])

  const aliased = parseDmsWsResult([
    { type: 'META', columnMetas: [{ columnLabel: 'user_name', columnName: 'name', columnTypeName: 'VARCHAR', tableName: 'users' }] },
    { type: 'ROWS', rows: [['alice']] },
    { type: 'EOF' },
  ], 10, null)
  assert.equal(aliased.columnMeta?.[0]?.sourceColumn, 'name')

  const unrelated = parseDmsWsResult([
    { type: 'META', columnMetas: [{ columnLabel: 'count' }] },
    { type: 'ROWS', rows: [[1]] },
    { type: 'EOF' },
  ], 10, null)
  assert.deepEqual(parseDmsDescribeRows(unrelated, 'users'), [])
})

test('parseDmsShowCreateRows extracts DDL text and preserves truncation', () => {
  const createTable = parseDmsWsResult([
    { type: 'META', columnMetas: [{ columnLabel: 'Table' }, { columnLabel: 'Create Table' }] },
    { type: 'ROWS', rows: [['users', 'CREATE TABLE `users` (\n  `id` bigint NOT NULL\n)']] },
    { type: 'EOF', attributes: { Truncated: true } },
  ], 10, null)
  assert.deepEqual(parseDmsShowCreateRows(createTable), {
    text: 'CREATE TABLE `users` (\n  `id` bigint NOT NULL\n)',
    truncated: true,
  })

  const createView = parseDmsWsResult([
    { type: 'META', columnMetas: [{ columnLabel: 'View' }, { columnLabel: 'Create View' }] },
    { type: 'ROWS', rows: [['v_users', 'CREATE VIEW `v_users` AS SELECT id FROM users']] },
    { type: 'EOF' },
  ], 10, null)
  assert.deepEqual(parseDmsShowCreateRows(createView), {
    text: 'CREATE VIEW `v_users` AS SELECT id FROM users',
    truncated: false,
  })

  const empty = parseDmsWsResult([
    { type: 'META', columnMetas: [{ columnLabel: 'Table' }, { columnLabel: 'Create Table' }] },
    { type: 'EOF' },
  ], 10, null)
  assert.equal(parseDmsShowCreateRows(empty), null)

  const nullDdl = parseDmsWsResult([
    { type: 'META', columnMetas: [{ columnLabel: 'Table' }, { columnLabel: 'Create Table' }] },
    { type: 'ROWS', rows: [['users', null]] },
    { type: 'EOF' },
  ], 10, null)
  assert.equal(parseDmsShowCreateRows(nullDdl), null)
})
