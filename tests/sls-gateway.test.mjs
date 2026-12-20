import assert from 'node:assert/strict'
import { test } from 'node:test'
import { GatewayError } from '../lib/application/ports.js'
import {
  parseSlsCliError,
  parseSlsIndexColumns,
  parseSlsLogstores,
  parseSlsProjects,
  parseSlsQueryResponse,
  SlsSqlGateway,
} from '../lib/infrastructure/sls/sls-sql-gateway.js'

const signal = () => new AbortController().signal

function fakeRunner(handler) {
  const calls = []
  return {
    binary: '/opt/homebrew/bin/aliyun',
    calls,
    async exec(args, sig) {
      calls.push({ args, sig })
      return await handler(args, sig)
    },
  }
}

test('parseSlsProjects decodes region-qualified ids and descriptions', () => {
  const targets = parseSlsProjects(JSON.stringify({
    projects: [
      { projectName: 'proj-bj', region: 'cn-beijing', description: '北京生产日志' },
      { name: 'proj-sh', region: 'cn-shanghai', description: '' },
      { description: 'missing name skipped' },
    ],
  }))
  assert.deepEqual(targets, [
    { id: 'sls:cn-beijing:proj-bj', name: 'proj-bj', type: 'sls', host: 'cn-beijing', port: null, database: null, description: '北京生产日志' },
    { id: 'sls:cn-shanghai:proj-sh', name: 'proj-sh', type: 'sls', host: 'cn-shanghai', port: null, database: null, description: null },
  ])
})

test('parseSlsLogstores and parseSlsIndexColumns handle live response shapes', () => {
  assert.deepEqual(parseSlsLogstores(JSON.stringify({ logstores: ['app-web', ' ', 'app-job'] })), ['app-web', 'app-job'])
  const cols = parseSlsIndexColumns(JSON.stringify({
    keys: {
      level: { type: 'text', alias: '日志级别', doc_value: true },
      raw_msg: { type: 'text', doc_value: false },
    },
  }), 'app-web')
  assert.deepEqual(cols.map(c => [c.name, c.type, c.comment]), [
    ['level', 'text', '日志级别'],
    ['raw_msg', 'text', 'search-only'],
    ['__time__', 'long', ''],
    ['__source__', 'text', ''],
    ['__topic__', 'text', ''],
  ])
})

test('parseSlsQueryResponse keeps meta.keys order for SQL and omits synthetic wrapper fields', () => {
  const res = parseSlsQueryResponse(JSON.stringify({
    data: [
      { __source__: '', __time__: '1797741198', __time___0: '1797741198', cnt: '5' },
      { __source__: '', __time__: '1797741197', __time___0: '1797741197', cnt: null },
    ],
    meta: {
      hasSQL: true,
      keys: ['__time__', 'cnt'],
      columnTypes: ['long', 'long'],
      limited: 100,
      progress: 'Complete',
      isAccurate: true,
      processedRows: 9342,
      processedBytes: 76175,
    },
  }), 100)
  assert.deepEqual(res.columns, ['__time__', 'cnt'])
  assert.deepEqual(res.rows, [
    [{ text: '1797741198', isNull: false }, { text: '5', isNull: false }],
    [{ text: '1797741197', isNull: false }, { text: 'NULL', isNull: true }],
  ])
  assert.deepEqual(res.columnMeta?.map(c => [c.name, c.type]), [['__time__', 'long'], ['cnt', 'long']])
  assert.equal(res.truncated, false)
  assert.deepEqual(res.messages, ['processedRows: 9342, processedBytes: 76175'])
})

test('parseSlsQueryResponse puts __time__ first for search results and detects truncation', () => {
  const res = parseSlsQueryResponse(JSON.stringify({
    data: [
      { content: 'boom', __time__: '1797740000', level: 'error' },
      { content: 'warn', __time__: '1797740001', level: 'warn' },
    ],
    meta: { hasSQL: false, keys: ['level', 'content'], progress: 'Incomplete', isAccurate: false },
  }), 2)
  assert.deepEqual(res.columns, ['__time__', 'level', 'content'])
  assert.equal(res.truncated, true)
  assert.deepEqual(res.messages, ['progress: Incomplete', 'isAccurate: false'])
})

test('parseSlsCliError formats structured JSON errors and falls back to plain stderr', () => {
  assert.equal(
    parseSlsCliError(JSON.stringify({ errorCode: 'LogStoreNotExist', errorMessage: 'logstore x does not exist' }), ''),
    'LogStoreNotExist: logstore x does not exist',
  )
  assert.equal(parseSlsCliError('', 'permission denied'), 'permission denied')
})

test('SlsSqlGateway lists projects with list-all fallback to list and propagates profile/region', async () => {
  const runner = fakeRunner(args => {
    if (args.includes('list-all')) return { exitCode: 1, stdout: '', stderr: 'unsupported' }
    return {
      exitCode: 0,
      stdout: JSON.stringify({ projects: [{ projectName: 'fallback-proj', region: 'cn-beijing' }] }),
      stderr: '',
    }
  })
  const gw = new SlsSqlGateway({ runner, profile: 'work', region: null, defaultTimeRange: 'last_1h' })
  const targets = await gw.listConnections(signal())
  assert.equal(targets.length, 1)
  assert.equal(targets[0].id, 'sls:cn-beijing:fallback-proj')
  assert.deepEqual(runner.calls[0].args, ['sls', 'project', 'list-all', '--size=500', '--format=json', '--profile=work'])
  assert.deepEqual(runner.calls[1].args, ['sls', 'project', 'list', '--size=500', '--format=json', '--profile=work'])
})

test('SlsSqlGateway execute uses --flag=value args, strips comments, and clamps search line count', async () => {
  const runner = fakeRunner(() => ({
    exitCode: 0,
    stdout: JSON.stringify({ data: [], meta: { hasSQL: false, progress: 'Complete' } }),
    stderr: '',
  }))
  const gw = new SlsSqlGateway({ runner, profile: null, region: 'cn-hangzhou', defaultTimeRange: 'last_1h' })

  await gw.execute({
    sql: '-- leading comment\n-- topic: access\n-level:debug',
    connectionId: 'sls:cn-beijing:proj-a',
    database: 'web-log',
    maxRows: 500,
    timeRange: null,
  }, signal())

  assert.deepEqual(runner.calls[0].args, [
    'sls', 'query',
    '--project=proj-a',
    '--logstore=web-log',
    '--query=-level:debug',
    '--format=json',
    '--time-range=last_1h',
    '--line=100',
    '--reverse=true',
    '--topic=access',
    '--region=cn-beijing',
  ])

  await gw.execute({
    sql: '-- from: now-2h\n-- to: now\n-- power-sql: true\n* | select count(*) as cnt',
    connectionId: 'sls:cn-beijing:proj-a',
    database: 'web-log',
    maxRows: 100,
  }, signal())

  assert.deepEqual(runner.calls[1].args, [
    'sls', 'query',
    '--project=proj-a',
    '--logstore=web-log',
    '--query=* | select count(*) as cnt',
    '--format=json',
    '--from=now-2h',
    '--to=now',
    '--power-sql=true',
    '--region=cn-beijing',
  ])
})

test('SlsSqlGateway rejects missing logstore and surfaces ENOENT as tool-unavailable', async () => {
  const gw = new SlsSqlGateway({
    runner: {
      binary: null,
      async exec() { throw new GatewayError('tool-unavailable', 'aliyun') },
    },
    profile: null,
    region: null,
    defaultTimeRange: 'last_1h',
  })
  await assert.rejects(
    () => gw.execute({ sql: '* | select 1', connectionId: 'sls:cn-beijing:p', database: null, maxRows: 10 }, signal()),
    error => error instanceof GatewayError && error.message === 'SLS logstore is required',
  )
  await assert.rejects(
    () => gw.execute({ sql: '* | select 1', connectionId: 'sls:cn-beijing:p', database: 'ls', maxRows: 10 }, signal()),
    error => error instanceof GatewayError && error.code === 'tool-unavailable',
  )
})
