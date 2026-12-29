import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  decodeSlsConnectionId,
  encodeSlsConnectionId,
  isSlsConnectionId,
  isSlsLanguage,
  looksLikeSlsQuery,
  parseSlsQuery,
} from '../lib/domain/sls-query.js'

test('connection id round-trips region and project', () => {
  const id = encodeSlsConnectionId('app-logs-demo', 'cn-beijing')
  assert.equal(id, 'sls:cn-beijing:app-logs-demo')
  assert.equal(isSlsConnectionId(id), true)
  assert.deepEqual(decodeSlsConnectionId(id), { region: 'cn-beijing', project: 'app-logs-demo' })

  const bare = encodeSlsConnectionId('my-proj', null)
  assert.equal(bare, 'sls::my-proj')
  assert.deepEqual(decodeSlsConnectionId(bare), { region: null, project: 'my-proj' })

  assert.equal(isSlsConnectionId('mysql-local'), false)
  assert.equal(decodeSlsConnectionId('mysql-local'), null)
  assert.equal(decodeSlsConnectionId('sls:no-separator'), null)
  assert.equal(decodeSlsConnectionId('sls:cn-beijing:  '), null)
})

test('recognizes SLS fence language labels case-insensitively', () => {
  for (const label of ['sls', 'SLS', 'sls-sql', 'slssql', 'aliyun-sls', 'spl']) {
    assert.equal(isSlsLanguage(label), true, label)
  }
  for (const label of ['sql', 'mysql', 'python', undefined]) {
    assert.equal(isSlsLanguage(label), false, String(label))
  }
})

test('parseSlsQuery strips leading comments, extracts directives, and classifies mode', () => {
  const parsed = parseSlsQuery([
    '-- project: example-project',
    '# logstore = app-logs',
    '-- region: cn-beijing',
    '-- time-range: last_24h',
    '-- topic: api',
    '-- power-sql: true',
    '-- explanatory comment that SLS CLI would reject',
    '* | select count(*) as cnt',
  ].join('\n'))
  assert.equal(parsed.project, 'example-project')
  assert.equal(parsed.logstore, 'app-logs')
  assert.equal(parsed.region, 'cn-beijing')
  assert.equal(parsed.timeRange, 'last_24h')
  assert.equal(parsed.topic, 'api')
  assert.equal(parsed.powerSql, true)
  assert.equal(parsed.mode, 'sql')
  assert.equal(parsed.query, '* | select count(*) as cnt')
})

test('parseSlsQuery distinguishes sql, spl, scan-mode sql, and search', () => {
  assert.equal(parseSlsQuery('* | select count(*) from log').mode, 'sql')
  assert.equal(parseSlsQuery('* | set session mode=scan; SELECT count(*) as c').mode, 'sql')
  assert.equal(parseSlsQuery('select count(*) as cnt').mode, 'sql')
  assert.equal(parseSlsQuery("* | where level = 'ERROR' | limit 10").mode, 'spl')
  assert.equal(parseSlsQuery('level:ERROR and status >= 500').mode, 'search')
  assert.equal(parseSlsQuery('-- from: now-2h\n-- to: now\n-level:debug').query, '-level:debug')
  assert.equal(parseSlsQuery('-- power_sql: false\n*').powerSql, false)
})

test('parseSlsQuery ignores pipes inside quotes and logical OR ||', () => {
  assert.equal(parseSlsQuery("msg:'a|b' and level:ERROR").mode, 'search')
  assert.equal(parseSlsQuery("a || b").mode, 'search')
  assert.equal(parseSlsQuery("SELECT a || '|' || b FROM t").mode, 'sql')
})

test('looksLikeSlsQuery matches SLS blocks without hijacking normal SQL or prose', () => {
  assert.equal(looksLikeSlsQuery('* | select count(*) as cnt'), true)
  assert.equal(looksLikeSlsQuery("level:ERROR | stats count(*) as c by service"), true)
  assert.equal(looksLikeSlsQuery("status >= 500 | parse-json content | project _time_, msg"), true)
  assert.equal(looksLikeSlsQuery('-- project: p1\n-- logstore: ls1\nlevel:ERROR'), true)
  assert.equal(looksLikeSlsQuery('SELECT a | b FROM t'), false)
  assert.equal(looksLikeSlsQuery('SELECT a || b FROM t'), false)
  assert.equal(looksLikeSlsQuery('just a regular sentence | with a pipe'), false)
  assert.equal(looksLikeSlsQuery(''), false)
})
