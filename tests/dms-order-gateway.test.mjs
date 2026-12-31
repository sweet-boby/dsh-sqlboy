import assert from 'node:assert/strict'
import { test } from 'node:test'
import { GatewayError } from '../lib/application/ports.js'
import {
  DMS_ORDER_META_CACHE_TTL_MS,
  DmsOrderGateway,
} from '../lib/infrastructure/dms/dms-order-gateway.js'

const sig = () => new AbortController().signal

function fakeBridge(handler) {
  const calls = []
  return {
    driver: 'cdp',
    available: true,
    calls,
    async evaluateOnDms(fnBody, arg, signal, options) {
      calls.push({ fnBody, arg, signal, options })
      return await handler(fnBody, arg, signal, calls.length, options)
    },
    async dispose() {},
  }
}

const sampleEntry = {
  dbId: '42001',
  instanceId: 'inst-demo-1',
  alias: 'orders-prod',
  schemaName: 'orders_db',
  dbType: 'mysql',
  envType: 'product',
  host: 'db.example.invalid',
  port: '3306',
  idc: 'cn-beijing',
  catalogName: null,
  permTypes: ['1'],
}

test('DmsOrderGateway getMetadata caches for 10 min and silently retries once on authRequired', async t => {
  t.mock.timers.enable({ apis: ['Date'] })
  let attempts = 0
  const bridge = fakeBridge((fnBody, _arg, _signal, _n, options) => {
    attempts += 1
    assert.equal(options?.target, 'order-page')
    assert.equal(fnBody.includes('/ndatacorrect/getClassifyList'), true)
    assert.equal(fnBody.includes('/ndatacorrect/getExecModeList'), true)
    if (attempts === 1) {
      assert.equal(options?.forceReload, undefined)
      return { authRequired: true }
    }
    if (attempts === 2) {
      assert.equal(options?.forceReload, true)
    } else {
      assert.equal(options?.forceReload, undefined)
    }
    return {
      ok: true,
      classifyRaw: JSON.stringify({ success: true, root: [{ key: 'BUG_FIX', value: 'Bug fix' }] }),
      execModeRaw: JSON.stringify({ success: true, root: [{ key: 'COMMITOR', value: 'Self execute' }] }),
    }
  })

  const gw = new DmsOrderGateway({
    bridge,
    resolveDatabase: async () => sampleEntry,
    queryTimeoutMs: 5000,
  })
  const meta = await gw.getMetadata(sig())
  assert.deepEqual(meta, {
    classifyList: [{ key: 'BUG_FIX', value: 'Bug fix' }],
    execModeList: [{ key: 'COMMITOR', value: 'Self execute' }],
  })
  assert.equal(attempts, 2)

  t.mock.timers.tick(DMS_ORDER_META_CACHE_TTL_MS - 1)
  await gw.getMetadata(sig())
  assert.equal(attempts, 2)

  t.mock.timers.tick(2)
  await gw.getMetadata(sig())
  assert.equal(attempts, 3)
})

test('DmsOrderGateway searchUsers skips blank queries and retries once on authRequired', async () => {
  let attempts = 0
  const bridge = fakeBridge((_fnBody, arg, _signal, _n, options) => {
    attempts += 1
    assert.equal(options?.target, 'order-page')
    assert.equal(arg.userName, 'alice')
    if (attempts === 1) return { authRequired: true }
    return {
      ok: true,
      rawJson: JSON.stringify({
        success: true,
        root: [{ id: 101, nickName: 'Alice', loginName: 'alice' }],
      }),
    }
  })

  const gw = new DmsOrderGateway({
    bridge,
    resolveDatabase: async () => sampleEntry,
    queryTimeoutMs: 5000,
  })

  assert.deepEqual(await gw.searchUsers('   ', sig()), [])
  assert.equal(attempts, 0)

  const users = await gw.searchUsers(' alice ', sig())
  assert.equal(attempts, 2)
  assert.equal(users.length, 1)
  assert.equal(users[0].id, 101)
})

test('DmsOrderGateway createOrder validates input, sends exact DC_COMMON TEXT payload, and never auto-retries', async () => {
  const seen = []
  let authFail = false
  const bridge = fakeBridge((fnBody, arg, _signal, _n, options) => {
    seen.push({ fnBody, arg, options })
    if (authFail) return { authRequired: true }
    return { ok: true, rawJson: JSON.stringify({ success: true, root: [900123] }) }
  })

  let resolved = null
  const gw = new DmsOrderGateway({
    bridge,
    resolveDatabase: async (connectionId, database) => {
      resolved = { connectionId, database }
      return sampleEntry
    },
    queryTimeoutMs: 5000,
  })

  await assert.rejects(
    () => gw.createOrder({
      connectionId: 'dms:inst-demo-1:mysql',
      database: 'orders_db',
      sql: 'UPDATE t SET a = 1 WHERE id = 1;',
      comment: '',
      classify: 'BUG_FIX',
      execMode: 'COMMITOR',
      estimateAffectRows: 1,
    }, sig()),
    err => err instanceof GatewayError && err.code === 'gateway-error',
  )
  assert.equal(seen.length, 0)

  const created = await gw.createOrder({
    connectionId: 'dms:inst-demo-1:mysql',
    database: 'orders_db',
    sql: 'UPDATE t SET a = 1 WHERE id = 1; UPDATE t SET a = 2 WHERE id = 2;',
    rollbackSql: 'UPDATE t SET a = 0 WHERE id IN (1, 2);',
    comment: 'Fix test rows',
    classify: 'BUG_FIX',
    execMode: 'COMMITOR',
    estimateAffectRows: 2,
    relatedUserIds: [101, 202],
  }, sig())

  assert.deepEqual(resolved, { connectionId: 'dms:inst-demo-1:mysql', database: 'orders_db' })
  assert.deepEqual(created, {
    orderId: 900123,
    detailUrl: 'https://dms.aliyun.com/order/page/DATA_CORRECT/detail/900123',
  })
  assert.equal(seen[0].options?.target, 'order-page')
  assert.equal(seen[0].options?.forceReload, undefined)
  assert.deepEqual(seen[0].arg.payload, {
    pluginType: 'DC_COMMON',
    comment: 'Fix test rows',
    relatedUserList: [101, 202],
    pluginParam: {
      classify: 'BUG_FIX',
      execMode: 'COMMITOR',
      dbItemList: [{ dbId: 42001, logic: false, dbType: 'mysql' }],
      estimateAffectRows: 2,
      sqlType: 'TEXT',
      execSql: 'UPDATE t SET a = 1 WHERE id = 1; UPDATE t SET a = 2 WHERE id = 2;',
      rbSQLType: 'TEXT',
      rbSQL: 'UPDATE t SET a = 0 WHERE id IN (1, 2);',
    },
  })

  authFail = true
  await assert.rejects(
    () => gw.createOrder({
      connectionId: 'dms:inst-demo-1:mysql',
      database: 'orders_db',
      sql: 'UPDATE t SET a = 1 WHERE id = 1;',
      comment: 'No retry',
      classify: 'BUG_FIX',
      execMode: 'COMMITOR',
      estimateAffectRows: 1,
    }, sig()),
    err => err instanceof GatewayError && err.code === 'auth-required',
  )
  // Must NOT auto-retry mutating createOrder.
  assert.equal(seen.length, 2)
})

test('DmsOrderGateway read-only detail/confirm retry once while mutating actions never auto-retry', async () => {
  let mode = 'ok'
  const bridge = fakeBridge((fnBody, arg, _signal, _n, options) => {
    assert.equal(options?.target, 'order-page')
    if (mode === 'auth') return { authRequired: true }
    if (fnBody.includes('/order/detail')) {
      return {
        ok: true,
        detailRaw: JSON.stringify({
          success: true,
          root: {
            id: arg.orderId,
            statusCode: 'new',
            statusDesc: 'Draft',
            comment: 'Demo order',
            pluginParam: { estimateAffectRows: 3 },
            pluginExtraData: { dcConfigDO: { currentTaskId: 77 } },
          },
        }),
        checkListRaw: JSON.stringify({
          success: true,
          root: {
            taskCheckDOList: [
              { checkStep: 'SQL_REVIEW', checkStepName: 'SQL review', checkStatus: 'PASS', checkResult: '{"message":"ok"}' },
            ],
          },
        }),
      }
    }
    if (fnBody.includes('getSubmitConfirmInfo')) {
      return {
        ok: true,
        rawJson: JSON.stringify({
          success: true,
          root: { dbNum: 1, sqlNum: 2, sqlNumOfSuccess: 2, totalAffectRows: 3, estimateAffectRows: 3, ignoreAffectRows: false },
        }),
      }
    }
    if (fnBody.includes('modifyExecSQL')) {
      return {
        ok: true,
        modifyRaw: JSON.stringify({ success: true }),
        retryRaw: JSON.stringify({ success: true }),
      }
    }
    return { ok: true, rawJson: JSON.stringify({ success: true }) }
  })

  const gw = new DmsOrderGateway({
    bridge,
    resolveDatabase: async () => sampleEntry,
    queryTimeoutMs: 5000,
  })

  const detail = await gw.getOrderDetail(900123, sig())
  assert.equal(detail.orderId, 900123)
  assert.equal(detail.precheckPassed, true)
  assert.equal(detail.canSubmitApproval, true)

  const confirm = await gw.getSubmitConfirmInfo(900123, sig())
  assert.equal(confirm.sqlNum, 2)

  await gw.modifyAffectRows(900123, 5, sig())
  await gw.modifyExecSqlAndRetry(900123, 'UPDATE t SET a = 1 WHERE id = 1;', sig())
  await gw.submitOrderApproval(900123, sig())
  await gw.closeOrder(900123, 'Cancel draft', sig())

  // Now verify mutating calls NEVER auto-retry on authRequired (1 call each),
  // whereas read-only calls retry once (2 calls each).
  mode = 'auth'
  const countBefore = bridge.calls.length

  await assert.rejects(() => gw.getOrderDetail(900123, sig()), e => e instanceof GatewayError && e.code === 'auth-required')
  assert.equal(bridge.calls.length - countBefore, 2)

  await assert.rejects(() => gw.getSubmitConfirmInfo(900123, sig()), e => e instanceof GatewayError && e.code === 'auth-required')
  assert.equal(bridge.calls.length - countBefore, 4)

  await assert.rejects(() => gw.modifyAffectRows(900123, 5, sig()), e => e instanceof GatewayError && e.code === 'auth-required')
  assert.equal(bridge.calls.length - countBefore, 5)

  await assert.rejects(() => gw.modifyExecSqlAndRetry(900123, 'UPDATE t SET a = 2;', sig()), e => e instanceof GatewayError && e.code === 'auth-required')
  assert.equal(bridge.calls.length - countBefore, 6)

  await assert.rejects(() => gw.submitOrderApproval(900123, sig()), e => e instanceof GatewayError && e.code === 'auth-required')
  assert.equal(bridge.calls.length - countBefore, 7)

  await assert.rejects(() => gw.closeOrder(900123, 'Cancel', sig()), e => e instanceof GatewayError && e.code === 'auth-required')
  assert.equal(bridge.calls.length - countBefore, 8)
})

test('DmsOrderGateway in-page script appends _csrf cookie and flags HTTP 200 HTML / CsrfTokenInvalid', async () => {
  let capturedScript = ''
  const bridge = fakeBridge(fnBody => {
    capturedScript = fnBody
    return { ok: true, rawJson: JSON.stringify({ success: true, root: [1] }) }
  })

  const gw = new DmsOrderGateway({
    bridge,
    resolveDatabase: async () => sampleEntry,
    queryTimeoutMs: 5000,
  })
  await gw.createOrder({
    connectionId: 'dms:inst-demo-1:mysql',
    database: 'orders_db',
    sql: 'UPDATE t SET a = 1 WHERE id = 1;',
    comment: 'Test csrf',
    classify: 'BUG_FIX',
    execMode: 'COMMITOR',
    estimateAffectRows: 1,
  }, sig())

  const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor
  const seenFetches = []
  const run = async (cookie, responseText) => {
    const prevFetch = globalThis.fetch
    const prevDoc = globalThis.document
    globalThis.document = { cookie }
    globalThis.fetch = async (url, init) => {
      seenFetches.push({ url, init })
      return { ok: true, status: 200, redirected: false, text: async () => responseText }
    }
    try {
      const fn = new AsyncFunction('arg', capturedScript)
      return await fn({ payload: { pluginType: 'DC_COMMON' } })
    } finally {
      globalThis.fetch = prevFetch
      globalThis.document = prevDoc
    }
  }

  const okRes = await run('_csrf=tok123; other=1', JSON.stringify({ success: true, root: [99] }))
  assert.equal(okRes.ok, true)
  assert.equal(seenFetches[0].url, '/order/create?_csrf=tok123')
  assert.deepEqual(JSON.parse(seenFetches[0].init.body), { pluginType: 'DC_COMMON', _csrf: 'tok123' })

  const htmlRes = await run('_csrf=null', '<!doctype html><html>login</html>')
  assert.deepEqual(htmlRes, { authRequired: true })

  const csrfRes = await run('_csrf=stale', JSON.stringify({ code: 'CsrfTokenInvalid' }))
  assert.deepEqual(csrfRes, { authRequired: true })
})
