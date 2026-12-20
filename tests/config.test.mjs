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
  const config = resolveConfig({ serverName: 'dbx2', readOnly: false, maxRows: 500, maxStatements: 4, defaultDatabase: 'genesis' })
  assert.equal(config.serverName, 'dbx2')
  assert.equal(config.readOnly, false)
  assert.equal(config.maxRows, 500)
  assert.equal(config.maxStatements, 4)
  assert.equal(config.defaultDatabase, 'genesis')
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
      defaultProject: 'k8s-log-x',
      defaultLogstore: 'app-logs',
      defaultTimeRange: 'last_6h',
      timeoutMs: 120_000,
    },
  }).sls
  assert.equal(custom.enabled, false)
  assert.equal(custom.cliPath, '/opt/homebrew/bin/aliyun')
  assert.equal(custom.profile, 'prod')
  assert.equal(custom.region, 'cn-beijing')
  assert.equal(custom.defaultProject, 'k8s-log-x')
  assert.equal(custom.defaultLogstore, 'app-logs')
  assert.equal(custom.defaultTimeRange, 'last_6h')
  assert.equal(custom.timeoutMs, 120_000)
})
