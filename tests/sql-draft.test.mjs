import assert from 'node:assert/strict'
import { test } from 'node:test'
import { isDraftModified, sliceSelection } from '../lib/domain/sql-draft.js'

test('an editor selection yields the selected statement', () => {
  const value = 'SELECT 1;\nSELECT 2;'
  assert.equal(sliceSelection(value, 10, 19), 'SELECT 2;')
  assert.equal(sliceSelection(value, 19, 10), 'SELECT 2;')
})

test('an empty or blank editor selection is no selection', () => {
  assert.equal(sliceSelection('SELECT 1;', 3, 3), null)
  assert.equal(sliceSelection('SELECT 1;\n\n', 9, 11), null)
})

test('a draft counts as modified only when the SQL it sends differs', () => {
  assert.equal(isDraftModified(null, 'SELECT 1'), false)
  assert.equal(isDraftModified('  SELECT 1\n', 'SELECT 1'), false)
  assert.equal(isDraftModified('SELECT 1 LIMIT 5', 'SELECT 1'), true)
})
