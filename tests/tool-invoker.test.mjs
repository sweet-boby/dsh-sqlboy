import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createToolInvoker, inspectDbxTools } from '../lib/infrastructure/cordis/tool-invoker.js'

const signal = () => new AbortController().signal

test('uses DSH 0.2.2+ batch execute({ calls }) when setExecutor or executable is present', async () => {
  let received = null
  const host = {
    get(key) {
      if (key !== 'tools') return undefined
      return {
        get: name => (name === 'mcp__dbx__dbx_execute_query' ? {} : undefined),
        setExecutor: () => {},
        async execute(input) {
          received = input
          const callId = input.calls[0].id
          return {
            results: [{
              callId,
              result: { isError: false, content: [{ type: 'text', text: '| ok |\n|---|\n| 1 |' }] },
            }],
          }
        },
      }
    },
  }
  const invoker = createToolInvoker(host)
  const outcome = await invoker.call({
    name: 'mcp__dbx__dbx_execute_query',
    arguments: { connection_id: 'c1', sql: 'SELECT 1' },
    signal: signal(),
  })
  assert.equal(outcome.ok, true)
  assert.equal(outcome.text, '| ok |\n|---|\n| 1 |')
  assert.equal(Array.isArray(received.calls), true)
  assert.equal(received.calls[0].type, 'tool_call')
  assert.equal(received.calls[0].name, 'mcp__dbx__dbx_execute_query')
  assert.deepEqual(JSON.parse(received.calls[0].arguments), { connection_id: 'c1', sql: 'SELECT 1' })
})

test('falls back to legacy single-call execute({ name, arguments, callId }) when batch markers are absent', async () => {
  let received = null
  const host = {
    get(key) {
      if (key !== 'tools') return undefined
      return {
        get: () => ({}),
        async execute(input) {
          received = input
          return { isError: false, content: [{ type: 'text', text: 'legacy-ok' }] }
        },
      }
    },
  }
  const invoker = createToolInvoker(host)
  const outcome = await invoker.call({
    name: 'mcp__dbx__dbx_list_connections',
    arguments: {},
    signal: signal(),
  })
  assert.deepEqual(outcome, { ok: true, text: 'legacy-ok' })
  assert.equal(received.name, 'mcp__dbx__dbx_list_connections')
  assert.deepEqual(received.arguments, {})
})

test('unwraps error.cause chain and strips generic batch wrapper message', async () => {
  const rootCause = new Error('MCP server dbx disconnected: EPIPE')
  const wrapper = new Error('Tool batch execution failed', { cause: rootCause })
  const host = {
    get() {
      return {
        get: () => ({}),
        executable: () => true,
        async execute() { throw wrapper },
      }
    },
  }
  const invoker = createToolInvoker(host)
  const outcome = await invoker.call({
    name: 'mcp__dbx__dbx_list_connections',
    arguments: {},
    signal: signal(),
  })
  assert.deepEqual(outcome, {
    ok: false,
    code: 'gateway-error',
    detail: 'MCP server dbx disconnected: EPIPE',
  })
})

test('reports missing tools service and missing tool names cleanly', async () => {
  const emptyInvoker = createToolInvoker({ get: () => undefined })
  assert.deepEqual(
    await emptyInvoker.call({ name: 'mcp__dbx__dbx_list_connections', arguments: {}, signal: signal() }),
    { ok: false, code: 'tool-unavailable', detail: 'tools' },
  )

  const missingToolInvoker = createToolInvoker({
    get: () => ({ get: () => undefined, execute: async () => ({ isError: false, content: [] }) }),
  })
  assert.deepEqual(
    await missingToolInvoker.call({ name: 'mcp__dbx__dbx_list_connections', arguments: {}, signal: signal() }),
    { ok: false, code: 'tool-unavailable', detail: 'mcp__dbx__dbx_list_connections' },
  )
})

test('inspectDbxTools reports core and desktop tool readiness accurately', () => {
  const noService = inspectDbxTools({ get: () => undefined }, 'dbx')
  assert.equal(noService.ok, false)
  assert.equal(noService.toolsService, false)
  assert.equal(noService.missingCoreTools.length, 5)
  assert.equal(noService.desktopHandoffAvailable, false)

  const registered = new Set([
    'mcp__dbx__dbx_list_connections',
    'mcp__dbx__dbx_list_databases',
    'mcp__dbx__dbx_list_tables',
    'mcp__dbx__dbx_describe_table',
    'mcp__dbx__dbx_execute_query',
    'mcp__dbx__dbx_execute_and_show',
  ])
  const healthy = inspectDbxTools({ get: () => ({ get: name => (registered.has(name) ? {} : undefined) }) }, 'dbx')
  assert.equal(healthy.ok, true)
  assert.equal(healthy.toolsService, true)
  assert.deepEqual(healthy.missingCoreTools, [])
  assert.equal(healthy.desktopHandoffAvailable, true)
  assert.equal(healthy.registeredTools.length, 6)
})

test('uses DSH 0.3.0+ batch execute({ calls }) when composable registry methods are present', async () => {
  let received = null
  const host = {
    get(key) {
      if (key !== 'tools') return undefined
      return {
        get: name => (name === 'mcp__dbx__dbx_list_connections' ? {} : undefined),
        getAll: () => [],
        setRoot: () => () => {},
        setHosts: () => () => {},
        include: () => () => {},
        guard: () => () => {},
        async execute(input) {
          received = input
          const callId = input.calls[0].id
          return {
            results: [{
              callId,
              result: { isError: false, content: [{ type: 'text', text: '| id | name |\n|---|---|\n| db1 | staging |' }] },
            }],
          }
        },
      }
    },
  }
  const invoker = createToolInvoker(host)
  const outcome = await invoker.call({
    name: 'mcp__dbx__dbx_list_connections',
    arguments: {},
    signal: signal(),
  })
  assert.equal(outcome.ok, true)
  assert.equal(outcome.text, '| id | name |\n|---|---|\n| db1 | staging |')
  assert.equal(Array.isArray(received.calls), true)
  assert.equal(received.calls[0].type, 'tool_call')
  assert.equal(received.calls[0].name, 'mcp__dbx__dbx_list_connections')
  assert.deepEqual(JSON.parse(received.calls[0].arguments), {})
})

test('handles tools.get() throwing ToolRegistryUnavailableError cleanly in invoker and inspectDbxTools', async () => {
  const host = {
    get(key) {
      if (key !== 'tools') return undefined
      return {
        get() {
          throw new Error('The selected tool registry is unavailable')
        },
        setRoot: () => () => {},
        execute: async () => ({ results: [] }),
      }
    },
  }
  const health = inspectDbxTools(host, 'dbx')
  assert.equal(health.ok, false)
  assert.equal(health.toolsService, true)
  assert.equal(health.missingCoreTools.length, 5)
  assert.equal(health.desktopHandoffAvailable, false)

  const invoker = createToolInvoker(host)
  assert.deepEqual(
    await invoker.call({ name: 'mcp__dbx__dbx_list_connections', arguments: {}, signal: signal() }),
    { ok: false, code: 'tool-unavailable', detail: 'mcp__dbx__dbx_list_connections' },
  )
})
