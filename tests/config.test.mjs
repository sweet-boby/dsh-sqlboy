import assert from 'node:assert/strict'
import { test } from 'node:test'
import { MAX_ROWS_CEILING, resolveConfig } from '../lib/config.js'

test('an absent config resolves to the documented defaults', () => {
  const config = resolveConfig(undefined)
  assert.equal(config.serverName, 'dbx')
  assert.equal(config.readOnly, true)
  assert.equal(config.maxRows, 100)
  assert.equal(config.maxStatements, 1)
  assert.equal(config.columnMetadata, true)
  assert.equal(config.defaultConnectionId, null)
  assert.equal(config.defaultDatabase, null)
})

test('valid overrides are kept', () => {
  const config = resolveConfig({ serverName: 'dbx2', readOnly: false, maxRows: 500, maxStatements: 4, defaultDatabase: 'app_db' })
  assert.equal(config.serverName, 'dbx2')
  assert.equal(config.readOnly, false)
  assert.equal(config.maxRows, 500)
  assert.equal(config.maxStatements, 4)
  assert.equal(config.defaultDatabase, 'app_db')
})

test('catalog enrichment is switchable per deployment', () => {
  assert.equal(resolveConfig({ columnMetadata: false }).columnMetadata, false)
  assert.throws(() => resolveConfig({ columnMetadata: 'yes' }), /columnMetadata/u)
})

test('the row ceiling is the documented maximum', () => {
  assert.equal(MAX_ROWS_CEILING, 1000)
  assert.equal(resolveConfig({ maxRows: MAX_ROWS_CEILING }).maxRows, MAX_ROWS_CEILING)
})

test('misconfiguration fails loud at load', () => {
  assert.throws(() => resolveConfig({ maxRows: 0 }), /maxRows/u)
  assert.throws(() => resolveConfig({ maxRows: 1001 }), /maxRows/u)
  assert.throws(() => resolveConfig({ maxStatements: 0 }), /maxStatements/u)
  assert.throws(() => resolveConfig({ serverName: 'not valid!' }), /serverName/u)
  assert.throws(() => resolveConfig('nope'), /config/u)
  assert.throws(() => resolveConfig({ sls: 'nope' }), /config\.sls/u)
  assert.throws(() => resolveConfig({ sls: { timeoutMs: 10 } }), /timeoutMs/u)
  assert.throws(() => resolveConfig({ dms: 'nope' }), /config\.dms/u)
  assert.throws(() => resolveConfig({ dms: [] }), /config\.dms/u)
  assert.throws(() => resolveConfig({ dms: { driver: 'playwright' } }), /driver/u)
  assert.throws(() => resolveConfig({ dms: { driver: 42 } }), /driver/u)
  assert.throws(() => resolveConfig({ dms: { cdpUrl: 'ftp://127.0.0.1:9222' } }), /cdpUrl/u)
  assert.throws(() => resolveConfig({ dms: { cdpUrl: 'not-a-url' } }), /cdpUrl/u)
  assert.throws(() => resolveConfig({ dms: { idleTimeoutMs: 5_000 } }), /idleTimeoutMs/u)
  assert.throws(() => resolveConfig({ dms: { idleTimeoutMs: 4_000_000 } }), /idleTimeoutMs/u)
  assert.throws(() => resolveConfig({ dms: { queryTimeoutMs: 500 } }), /queryTimeoutMs/u)
  assert.throws(() => resolveConfig({ dms: { queryTimeoutMs: 700_000 } }), /queryTimeoutMs/u)
  assert.throws(() => resolveConfig({ dms: { readOnly: 'yes' } }), /readOnly/u)
  assert.throws(() => resolveConfig({ dms: { prodOnly: 'yes' } }), /prodOnly/u)
  assert.throws(() => resolveConfig({ dms: { changeOrder: 'yes' } }), /changeOrder/u)
})

test('dms config defaults to opt-in safe settings and accepts valid overrides', () => {
  const defaults = resolveConfig(undefined).dms
  assert.equal(defaults.enabled, false)
  assert.equal(defaults.driver, 'auto')
  assert.equal(defaults.cdpUrl, null)
  assert.equal(defaults.cliPath, null)
  assert.equal(defaults.readOnly, true)
  assert.equal(defaults.prodOnly, false)
  assert.equal(defaults.columnMetadata, true)
  assert.equal(defaults.changeOrder, false)
  assert.equal(defaults.idleTimeoutMs, 900_000)
  assert.equal(defaults.queryTimeoutMs, 60_000)

  const custom = resolveConfig({
    dms: {
      enabled: true,
      driver: 'cdp',
      cdpUrl: 'http://127.0.0.1:9222',
      cliPath: '/usr/local/bin/ego-browser',
      readOnly: false,
      prodOnly: true,
      columnMetadata: false,
      changeOrder: true,
      idleTimeoutMs: 300_000,
      queryTimeoutMs: 30_000,
    },
  }).dms
  assert.equal(custom.enabled, true)
  assert.equal(custom.driver, 'cdp')
  assert.equal(custom.cdpUrl, 'http://127.0.0.1:9222')
  assert.equal(custom.cliPath, '/usr/local/bin/ego-browser')
  assert.equal(custom.readOnly, false)
  assert.equal(custom.prodOnly, true)
  assert.equal(custom.columnMetadata, false)
  assert.equal(custom.changeOrder, true)
  assert.equal(custom.idleTimeoutMs, 300_000)
  assert.equal(custom.queryTimeoutMs, 30_000)
})

test('sls config resolves defaults and accepts valid overrides', () => {
  const defaults = resolveConfig(undefined).sls
  assert.equal(defaults.enabled, true)
  assert.equal(defaults.cliPath, null)
  assert.equal(defaults.profile, null)
  assert.equal(defaults.region, null)
  assert.equal(defaults.defaultProject, null)
  assert.equal(defaults.defaultLogstore, null)
  assert.equal(defaults.defaultTimeRange, 'last_1h')
  assert.equal(defaults.timeoutMs, 60_000)

  const custom = resolveConfig({
    sls: {
      enabled: false,
      cliPath: '/opt/homebrew/bin/aliyun',
      profile: 'prod',
      region: 'cn-beijing',
      defaultProject: 'app-logs-x',
      defaultLogstore: 'app-logs',
      defaultTimeRange: 'last_6h',
      timeoutMs: 120_000,
    },
  }).sls
  assert.equal(custom.enabled, false)
  assert.equal(custom.cliPath, '/opt/homebrew/bin/aliyun')
  assert.equal(custom.profile, 'prod')
  assert.equal(custom.region, 'cn-beijing')
  assert.equal(custom.defaultProject, 'app-logs-x')
  assert.equal(custom.defaultLogstore, 'app-logs')
  assert.equal(custom.defaultTimeRange, 'last_6h')
  assert.equal(custom.timeoutMs, 120_000)
})
