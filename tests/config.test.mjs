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
})
