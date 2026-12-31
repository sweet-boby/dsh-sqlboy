import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { GatewayError } from '../lib/application/ports.js'
import { createCdpBrowserBridge } from '../lib/infrastructure/dms/cdp-browser-bridge.js'
import {
  DMS_CONSOLE_ENTRY_URL,
  DMS_ORDER_ENTRY_URL,
  extractMarkedPayload,
  isAliyunLoginUrl,
  isDmsConsoleUrl,
  isDmsOrderUrl,
} from '../lib/infrastructure/dms/dms-browser-bridge.js'
import {
  buildEvaluateScript,
  createEgoBrowserBridge,
  EGO_JSON_END,
  EGO_JSON_START,
  resolveEgoBrowserBinary,
} from '../lib/infrastructure/dms/ego-browser-bridge.js'

const WS_MAGIC = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11'

/** Encode one unmasked RFC6455 text frame from server to client. */
function encodeWsText(text) {
  const payload = Buffer.from(text, 'utf8')
  if (payload.length < 126) {
    return Buffer.concat([Buffer.from([0x81, payload.length]), payload])
  }
  if (payload.length < 65536) {
    const header = Buffer.alloc(4)
    header[0] = 0x81
    header[1] = 126
    header.writeUInt16BE(payload.length, 2)
    return Buffer.concat([header, payload])
  }
  const header = Buffer.alloc(10)
  header[0] = 0x81
  header[1] = 127
  header.writeBigUInt64BE(BigInt(payload.length), 2)
  return Buffer.concat([header, payload])
}

/** Parse as many complete RFC6455 client frames as are buffered. */
function decodeWsFrames(buffer) {
  const frames = []
  let offset = 0
  while (offset + 2 <= buffer.length) {
    const opcode = buffer[offset] & 0x0f
    const masked = (buffer[offset + 1] & 0x80) !== 0
    let len = buffer[offset + 1] & 0x7f
    let cursor = offset + 2
    if (len === 126) {
      if (cursor + 2 > buffer.length) break
      len = buffer.readUInt16BE(cursor)
      cursor += 2
    } else if (len === 127) {
      if (cursor + 8 > buffer.length) break
      len = Number(buffer.readBigUInt64BE(cursor))
      cursor += 8
    }
    const maskLen = masked ? 4 : 0
    if (cursor + maskLen + len > buffer.length) break
    const payload = Buffer.alloc(len)
    if (masked) {
      const mask = buffer.subarray(cursor, cursor + 4)
      cursor += 4
      for (let i = 0; i < len; i++) {
        payload[i] = buffer[cursor + i] ^ mask[i % 4]
      }
    } else {
      buffer.copy(payload, 0, cursor, cursor + len)
    }
    cursor += len
    frames.push({ opcode, payload })
    offset = cursor
  }
  return { frames, rest: buffer.subarray(offset) }
}

/** Start a lightweight fake Chrome CDP HTTP + WebSocket endpoint. */
async function startFakeCdpServer(config) {
  const requests = []
  const closedIds = []
  const sockets = new Set()

  const server = http.createServer((req, res) => {
    const url = req.url ?? ''
    requests.push({ method: req.method, url })

    if (req.method === 'GET' && url === '/json/list') {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify(config.targets))
      return
    }

    if (url.startsWith('/json/new?')) {
      if (req.method === 'PUT' && config.rejectPutNew) {
        res.writeHead(405, { 'content-type': 'text/plain' })
        res.end('Method Not Allowed')
        return
      }
      const created = config.newTarget ?? {
        id: 'created-tab-1',
        type: 'page',
        url: DMS_CONSOLE_ENTRY_URL,
        webSocketDebuggerUrl: config.wsUrl,
      }
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify(created))
      return
    }

    if (req.method === 'GET' && url.startsWith('/json/close/')) {
      const id = decodeURIComponent(url.slice('/json/close/'.length))
      closedIds.push(id)
      res.writeHead(200, { 'content-type': 'text/plain' })
      res.end('Target is closing')
      return
    }

    res.writeHead(404)
    res.end('not found')
  })

  server.on('upgrade', (req, socket) => {
    sockets.add(socket)
    const key = req.headers['sec-websocket-key']
    const accept = createHash('sha1').update(String(key) + WS_MAGIC).digest('base64')
    socket.write([
      'HTTP/1.1 101 Switching Protocols',
      'Upgrade: websocket',
      'Connection: Upgrade',
      'Sec-WebSocket-Accept: ' + accept,
      '',
      '',
    ].join('\r\n'))

    let buf = Buffer.alloc(0)
    socket.on('data', chunk => {
      buf = Buffer.concat([buf, chunk])
      const { frames, rest } = decodeWsFrames(buf)
      buf = rest
      for (const frame of frames) {
        if (frame.opcode === 0x08) {
          socket.end()
          continue
        }
        if (frame.opcode !== 0x01) continue
        const msg = JSON.parse(frame.payload.toString('utf8'))
        const result = config.onCdp(msg)
        socket.write(encodeWsText(JSON.stringify({ id: msg.id, ...result })))
      }
    })
    socket.on('close', () => { sockets.delete(socket) })
    socket.on('error', () => { sockets.delete(socket) })
  })

  await new Promise(resolve => { server.listen(0, '127.0.0.1', resolve) })
  const addr = server.address()
  const baseUrl = 'http://127.0.0.1:' + String(addr.port)
  const wsUrl = 'ws://127.0.0.1:' + String(addr.port) + '/devtools/page/1'
  config.wsUrl = wsUrl
  for (const t of config.targets) {
    if (t.webSocketDebuggerUrl === '__AUTO__') t.webSocketDebuggerUrl = wsUrl
  }
  if (config.newTarget && config.newTarget.webSocketDebuggerUrl === '__AUTO__') {
    config.newTarget.webSocketDebuggerUrl = wsUrl
  }

  return {
    baseUrl,
    wsUrl,
    requests,
    closedIds,
    async close() {
      for (const s of sockets) s.destroy()
      await new Promise(resolve => { server.close(resolve) })
    },
  }
}

test('helper predicates detect login URLs, DMS origin, marked payloads, and binary paths', () => {
  assert.equal(isAliyunLoginUrl('https://account.aliyun.com/login/login.htm'), true)
  assert.equal(isAliyunLoginUrl('https://signin.aliyun.com/sso'), true)
  assert.equal(isAliyunLoginUrl('https://passport.aliyun.com/auth'), true)
  assert.equal(isAliyunLoginUrl('https://login.aliyun.com/login'), true)
  assert.equal(isAliyunLoginUrl('https://dmsnext.console.aliyun.com/_console/sql-console'), false)
  assert.equal(isAliyunLoginUrl('not-a-url'), false)

  assert.equal(isDmsConsoleUrl('https://dmsnext.console.aliyun.com/_console/sql-console'), true)
  assert.equal(isDmsConsoleUrl('https://example.com/'), false)

  assert.equal(isDmsOrderUrl('https://dms.aliyun.com/order/page'), true)
  assert.equal(isDmsOrderUrl('https://dmsnext.console.aliyun.com/_console/sql-console'), false)

  const noisy = [
    '[ego-browser:notice] update available',
    EGO_JSON_START + '{"ok":true,"value":{"n":42}}' + EGO_JSON_END,
    '[ego-browser:notice] done',
  ].join('\n')
  assert.equal(extractMarkedPayload(noisy, EGO_JSON_START, EGO_JSON_END), '{"ok":true,"value":{"n":42}}')
  assert.equal(extractMarkedPayload('no markers here', EGO_JSON_START, EGO_JSON_END), null)

  const tmp = mkdtempSync(path.join(os.tmpdir(), 'dsb-ego-bin-'))
  try {
    const fakeBin = path.join(tmp, 'ego-browser')
    writeFileSync(fakeBin, '#!/bin/sh\nexit 0\n', 'utf8')
    chmodSync(fakeBin, 0o755)
    assert.equal(resolveEgoBrowserBinary(fakeBin), fakeBin)
    assert.equal(resolveEgoBrowserBinary(path.join(tmp, 'missing')), null)
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
})

test('createCdpBrowserBridge reuses an existing DMS tab and never closes user tabs on dispose', async () => {
  const cdp = await startFakeCdpServer({
    targets: [
      { id: 'other-tab', type: 'page', url: 'https://example.com', webSocketDebuggerUrl: '__AUTO__' },
      { id: 'user-dms-tab', type: 'page', url: 'https://dmsnext.console.aliyun.com/_console/sql-console', webSocketDebuggerUrl: '__AUTO__' },
    ],
    onCdp(msg) {
      assert.equal(msg.method, 'Runtime.evaluate')
      const expr = msg.params.expression
      if (expr.includes('hasSecToken')) {
        return { result: { result: { type: 'object', value: { readyState: 'complete', href: DMS_CONSOLE_ENTRY_URL, hasSecToken: true } } } }
      }
      return { result: { result: { type: 'object', value: { echoed: expr.includes('{"x":7}'), ok: true } } } }
    },
  })
  try {
    const bridge = createCdpBrowserBridge({ cdpUrl: cdp.baseUrl, idleTimeoutMs: 60_000, queryTimeoutMs: 5000 })
    assert.equal(bridge.driver, 'cdp')
    assert.equal(bridge.available, true)
    const out = await bridge.evaluateOnDms('return { echoed: true, x: arg.x }', { x: 7 }, new AbortController().signal)
    assert.deepEqual(out, { echoed: true, ok: true })
    await bridge.dispose()
    assert.equal(cdp.requests.some(r => r.url.startsWith('/json/new')), false)
    assert.deepEqual(cdp.closedIds, [])
  } finally {
    await cdp.close()
  }
})

test('createCdpBrowserBridge creates a tab via PUT /json/new (with GET fallback) and closes it on dispose', async () => {
  const cdp = await startFakeCdpServer({
    targets: [],
    rejectPutNew: true,
    onCdp(msg) {
      const expr = msg.params.expression
      if (expr.includes('hasSecToken')) {
        return { result: { result: { type: 'object', value: { readyState: 'complete', href: DMS_CONSOLE_ENTRY_URL, hasSecToken: true } } } }
      }
      return { result: { result: { type: 'object', value: { ok: 1 } } } }
    },
  })
  try {
    const bridge = createCdpBrowserBridge({ cdpUrl: cdp.baseUrl, idleTimeoutMs: 60_000, queryTimeoutMs: 5000 })
    const out = await bridge.evaluateOnDms('return { ok: 1 }', {}, new AbortController().signal)
    assert.deepEqual(out, { ok: 1 })
    assert.equal(cdp.requests.some(r => r.method === 'PUT' && r.url.startsWith('/json/new?')), true)
    assert.equal(cdp.requests.some(r => r.method === 'GET' && r.url.startsWith('/json/new?')), true)
    await bridge.dispose()
    assert.deepEqual(cdp.closedIds, ['created-tab-1'])
  } finally {
    await cdp.close()
  }
})

test('createCdpBrowserBridge throws auth-required when redirected to Aliyun login', async () => {
  const cdp = await startFakeCdpServer({
    targets: [
      { id: 'dms-login-tab', type: 'page', url: DMS_CONSOLE_ENTRY_URL, webSocketDebuggerUrl: '__AUTO__' },
    ],
    onCdp() {
      return {
        result: {
          result: {
            type: 'object',
            value: { readyState: 'complete', href: 'https://signin.aliyun.com/login', hasSecToken: false },
          },
        },
      }
    },
  })
  try {
    const bridge = createCdpBrowserBridge({ cdpUrl: cdp.baseUrl, idleTimeoutMs: 60_000, queryTimeoutMs: 5000 })
    await assert.rejects(
      () => bridge.evaluateOnDms('return 1', null, new AbortController().signal),
      err => err instanceof GatewayError && err.code === 'auth-required',
    )
    await bridge.dispose()
  } finally {
    await cdp.close()
  }
})

test('createCdpBrowserBridge surfaces exceptionDetails and unreachable endpoints cleanly', async () => {
  const cdp = await startFakeCdpServer({
    targets: [
      { id: 'dms-err-tab', type: 'page', url: DMS_CONSOLE_ENTRY_URL, webSocketDebuggerUrl: '__AUTO__' },
    ],
    onCdp(msg) {
      const expr = msg.params.expression
      if (expr.includes('hasSecToken')) {
        return { result: { result: { type: 'object', value: { readyState: 'complete', href: DMS_CONSOLE_ENTRY_URL, hasSecToken: true } } } }
      }
      return {
        result: {
          exceptionDetails: {
            text: 'Uncaught',
            exception: { description: 'Error: boom in page' },
          },
        },
      }
    },
  })
  try {
    const bridge = createCdpBrowserBridge({ cdpUrl: cdp.baseUrl, idleTimeoutMs: 60_000, queryTimeoutMs: 5000 })
    await assert.rejects(
      () => bridge.evaluateOnDms('throw new Error("boom in page")', null, new AbortController().signal),
      err => err instanceof GatewayError && err.code === 'gateway-error' && err.message.includes('boom in page'),
    )
    await bridge.dispose()
  } finally {
    await cdp.close()
  }

  const deadBridge = createCdpBrowserBridge({ cdpUrl: 'http://127.0.0.1:1', idleTimeoutMs: 60_000, queryTimeoutMs: 2000 })
  await assert.rejects(
    () => deadBridge.evaluateOnDms('return 1', null, new AbortController().signal),
    err => err instanceof GatewayError && err.code === 'tool-unavailable',
  )
  await deadBridge.dispose()
})

test('createCdpBrowserBridge reuses its login tab, auto-navigates after login, and succeeds without creating a second tab', async () => {
  let currentHref = 'https://signin.aliyun.com/login'
  let hasSecToken = false
  const navigatedUrls = []

  const cdp = await startFakeCdpServer({
    targets: [],
    onCdp(msg) {
      if (msg.method === 'Page.navigate') {
        navigatedUrls.push(msg.params.url)
        currentHref = DMS_CONSOLE_ENTRY_URL
        hasSecToken = true
        return { result: { frameId: 'f1' } }
      }
      const expr = msg.params.expression
      if (expr.includes('hasSecToken')) {
        return {
          result: {
            result: {
              type: 'object',
              value: { readyState: 'complete', href: currentHref, hasSecToken },
            },
          },
        }
      }
      return { result: { result: { type: 'object', value: { recovered: true } } } }
    },
  })
  try {
    const bridge = createCdpBrowserBridge({ cdpUrl: cdp.baseUrl, idleTimeoutMs: 60_000, queryTimeoutMs: 5000 })
    // 1. First call creates one tab which is currently on Aliyun login -> auth-required (tab kept open).
    await assert.rejects(
      () => bridge.evaluateOnDms('return { recovered: true }', null, new AbortController().signal),
      err => err instanceof GatewayError && err.code === 'auth-required',
    )
    const newTabCount = cdp.requests.filter(r => r.url.startsWith('/json/new?')).length
    assert.equal(newTabCount, 1)
    assert.deepEqual(cdp.closedIds, [])

    // 2. User finishes logging in and lands on dms.aliyun.com; bridge auto-navigates to dmsnext and succeeds.
    currentHref = 'https://dms.aliyun.com/new'
    hasSecToken = false
    const out = await bridge.evaluateOnDms('return { recovered: true }', null, new AbortController().signal)
    assert.deepEqual(out, { recovered: true })
    assert.deepEqual(navigatedUrls, [DMS_CONSOLE_ENTRY_URL])
    assert.equal(cdp.requests.filter(r => r.url.startsWith('/json/new?')).length, 1)

    await bridge.dispose()
    assert.deepEqual(cdp.closedIds, ['created-tab-1'])
  } finally {
    await cdp.close()
  }
})

test('createCdpBrowserBridge re-navigates a login-stuck owned tab on retry to pick up cookies from another tab', async () => {
  let currentHref = 'https://signin.aliyun.com/login'
  let hasSecToken = false
  const navigatedUrls = []

  const cdp = await startFakeCdpServer({
    targets: [],
    onCdp(msg) {
      if (msg.method === 'Page.navigate') {
        navigatedUrls.push(msg.params.url)
        currentHref = DMS_CONSOLE_ENTRY_URL
        hasSecToken = true
        return { result: { frameId: 'f1' } }
      }
      const expr = msg.params.expression
      if (expr.includes('hasSecToken')) {
        return {
          result: {
            result: {
              type: 'object',
              value: { readyState: 'complete', href: currentHref, hasSecToken },
            },
          },
        }
      }
      return { result: { result: { type: 'object', value: { viaSharedCookie: true } } } }
    },
  })
  try {
    const bridge = createCdpBrowserBridge({ cdpUrl: cdp.baseUrl, idleTimeoutMs: 60_000, queryTimeoutMs: 5000 })
    await assert.rejects(
      () => bridge.evaluateOnDms('return { viaSharedCookie: true }', null, new AbortController().signal),
      err => err instanceof GatewayError && err.code === 'auth-required',
    )
    assert.equal(cdp.requests.filter(r => r.url.startsWith('/json/new?')).length, 1)

    // User signed in via a different tab; owned tab is STILL on signin.aliyun.com.
    const out = await bridge.evaluateOnDms('return { viaSharedCookie: true }', null, new AbortController().signal)
    assert.deepEqual(out, { viaSharedCookie: true })
    assert.deepEqual(navigatedUrls, [DMS_CONSOLE_ENTRY_URL])
    assert.equal(cdp.requests.filter(r => r.url.startsWith('/json/new?')).length, 1)

    await bridge.dispose()
    assert.deepEqual(cdp.closedIds, ['created-tab-1'])
  } finally {
    await cdp.close()
  }
})

test('createEgoBrowserBridge extracts sentinel-marked JSON even when routed to stderr', async () => {
  const tmp = mkdtempSync(path.join(os.tmpdir(), 'dsb-ego-stderr-'))
  try {
    const fakeBin = path.join(tmp, 'ego-browser')
    const script = [
      '#!/usr/bin/env node',
      'process.stdin.resume()',
      'process.stdin.on("end", () => {',
      '  process.stderr.write("[ego-browser:notice] update available\\n")',
      `  process.stderr.write(${JSON.stringify(EGO_JSON_START)} + JSON.stringify({ ok: true, value: { from: "stderr" } }) + ${JSON.stringify(EGO_JSON_END)} + "\\n")`,
      '})',
      '',
    ].join('\n')
    writeFileSync(fakeBin, script, 'utf8')
    chmodSync(fakeBin, 0o755)
    const bridge = createEgoBrowserBridge({ cliPath: fakeBin, idleTimeoutMs: 60_000, queryTimeoutMs: 5000 })
    const out = await bridge.evaluateOnDms('return { from: "stderr" }', {}, new AbortController().signal)
    assert.deepEqual(out, { from: 'stderr' })
    await bridge.dispose()
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
})

test('buildEvaluateScript reclaims delegated TaskSpaces via takeOverTaskSpace and honors forceReload', () => {
  const script = buildEvaluateScript('return 1', { a: 1 }, true)
  assert.equal(script.includes('existing.ownership === "agentDelegatedToUser"'), true)
  assert.equal(script.includes('await takeOverTaskSpace(existing.id)'), true)
  assert.equal(script.includes('stillOnLogin'), false)
  assert.equal(script.includes('login.aliyun.com'), true)
  assert.equal(script.includes('if (FORCE_RELOAD || !isTargetUrl(currentUrl))'), true)
  assert.equal(script.includes('probe.readyState === "complete" && isLoginUrl(probe.href)'), true)
  assert.equal(script.includes('await task.handOff()'), true)
  assert.equal(script.includes('const FORCE_RELOAD = true;'), true)
  assert.equal(script.includes('delete window.__dshSqlboyDmsWs;'), true)
  assert.equal(script.includes('const TARGET = "sql-console";'), true)

  const orderScript = buildEvaluateScript('return 2', { b: 2 }, false, 'order-page')
  assert.equal(orderScript.includes('const TARGET = "order-page";'), true)
  assert.equal(orderScript.includes(JSON.stringify(DMS_ORDER_ENTRY_URL)), true)
  assert.equal(orderScript.includes('p.label === "p2"'), true)
  assert.equal(orderScript.includes('!isLoginUrl(probe.href) && isOrderUrl(probe.href)'), true)
})

test('createCdpBrowserBridge isolates sql-console and order-page tabs and skips SEC_TOKEN on order-page', async () => {
  const cdp = await startFakeCdpServer({
    targets: [
      { id: 'user-sql-tab', type: 'page', url: DMS_CONSOLE_ENTRY_URL, webSocketDebuggerUrl: '__AUTO__' },
    ],
    newTarget: {
      id: 'created-order-tab',
      type: 'page',
      url: DMS_ORDER_ENTRY_URL,
      webSocketDebuggerUrl: '__AUTO__',
    },
    onCdp(msg) {
      const expr = msg.params.expression
      if (expr.includes('hasSecToken')) {
        return {
          result: {
            result: {
              type: 'object',
              value: { readyState: 'complete', href: DMS_ORDER_ENTRY_URL, hasSecToken: false },
            },
          },
        }
      }
      return { result: { result: { type: 'object', value: { ok: 'order' } } } }
    },
  })
  try {
    const bridge = createCdpBrowserBridge({ cdpUrl: cdp.baseUrl, idleTimeoutMs: 60_000, queryTimeoutMs: 5000 })
    const out = await bridge.evaluateOnDms('return { ok: "order" }', {}, new AbortController().signal, { target: 'order-page' })
    assert.deepEqual(out, { ok: 'order' })
    const newTabReq = cdp.requests.find(r => r.url.startsWith('/json/new?'))
    assert.ok(newTabReq)
    assert.equal(decodeURIComponent(newTabReq.url.slice('/json/new?'.length)), DMS_ORDER_ENTRY_URL)
    await bridge.dispose()
    // Closed only the created order tab, never the user's SQL console tab.
    assert.deepEqual(cdp.closedIds, ['created-order-tab'])
  } finally {
    await cdp.close()
  }
})
