import assert from 'node:assert/strict'
import { test } from 'node:test'
import { joinSelectedLines, pickRunSql } from '../lib/domain/sql-selection.js'

test('selected lines join back into one source', () => {
  assert.equal(joinSelectedLines(['SELECT 1;', 'SELECT 2;']), 'SELECT 1;\nSELECT 2;')
})

test('a partially selected first and last line keep only what was selected', () => {
  assert.equal(joinSelectedLines(['1;', 'SELECT 2;']), '1;\nSELECT 2;')
})

test('a blank selection is no selection', () => {
  assert.equal(joinSelectedLines([]), null)
  assert.equal(joinSelectedLines(['   ', '\t']), null)
})

test('the run sends the selection when there is one, the block otherwise', () => {
  assert.equal(pickRunSql('SELECT 2;', 'SELECT 1;\nSELECT 2;'), 'SELECT 2;')
  assert.equal(pickRunSql(null, '  SELECT 1;  '), 'SELECT 1;')
  assert.equal(pickRunSql('   ', 'SELECT 1;'), 'SELECT 1;')
})
