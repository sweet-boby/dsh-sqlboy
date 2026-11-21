import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readTableDetails } from '../lib/client/api.js'

test('a host missing the table-details route gets a restart hint, but auth errors do not', async t => {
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
