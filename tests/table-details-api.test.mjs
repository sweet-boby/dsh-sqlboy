import assert from 'node:assert/strict'
import { test } from 'node:test'
import { invalidateRunnerConfig, readHealth, readTableDetails } from '../lib/client/api.js'

test('a host missing the table-details route gets a restart hint, but auth errors do not', async t => {
  invalidateRunnerConfig()
  let status = 405
  t.mock.method(globalThis, 'fetch', async path => path === '/dsh-sqlboy/config.json'
    ? new Response(JSON.stringify({ token: 'test' }))
    : new Response(null, { status }))
  const read = () => readTableDetails({ connectionId: 'c1', database: 'db', table: 'events' }, new AbortController().signal)
  for (const missing of [405, 404]) {
    status = missing
    assert.deepEqual(await read(), { ok: false, reason: 'host-route-unavailable' })
  }
  status = 403
  assert.deepEqual(await read(), { ok: false, failure: { code: 'gateway-error', detail: 'HTTP 403' } })
})

test('a 403 caused by a stale token after host restart refreshes config.json once and retries transparently', async t => {
  invalidateRunnerConfig()
  let configFetches = 0
  let currentToken = 'old-tok'
  let healthCalls = 0
  t.mock.method(globalThis, 'fetch', async (path, init) => {
    if (path === '/dsh-sqlboy/config.json') {
      configFetches += 1
      currentToken = configFetches === 1 ? 'old-tok' : 'fresh-tok'
      return new Response(JSON.stringify({ token: currentToken }))
    }
    healthCalls += 1
    const sent = init?.headers?.['x-dsh-sqlboy-token']
    if (sent !== 'fresh-tok') return new Response(JSON.stringify({ ok: false }), { status: 403 })
    return new Response(JSON.stringify({
      ok: true,
      toolsService: true,
      serverName: 'dbx',
      registeredTools: ['mcp__dbx__dbx_execute_query'],
      missingCoreTools: [],
      desktopHandoffAvailable: true,
    }), { status: 200 })
  })
  const payload = await readHealth(new AbortController().signal)
  assert.equal(payload.ok, true)
  assert.equal(configFetches, 2)
  assert.equal(healthCalls, 2)
})
