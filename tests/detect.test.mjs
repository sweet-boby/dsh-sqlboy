import assert from 'node:assert/strict'
import { test } from 'node:test'
import { decideFenceLanguage } from '../lib/client/detect.js'

test('a SQL label wins outright', () => {
  assert.equal(decideFenceLanguage('sql', 'SELECT 1'), 'sql')
  assert.equal(decideFenceLanguage('mysql', 'SELECT 1'), 'mysql')
  assert.equal(decideFenceLanguage('postgres', 'select 1'), 'postgres')
})

test('another language label is respected even when the text looks like SQL', () => {
  assert.equal(decideFenceLanguage('python', "cursor.execute('SELECT * FROM orders')"), null)
  assert.equal(decideFenceLanguage('bash', 'SELECT 1'), null)
})

test('an unlabelled block is guessed from its content', () => {
  assert.equal(decideFenceLanguage(null, 'SELECT id FROM orders WHERE id > 3'), 'sql')
  assert.equal(decideFenceLanguage(null, 'DELETE FROM orders'), 'sql')
  assert.equal(decideFenceLanguage(null, 'just a sentence about orders'), null)
  assert.equal(decideFenceLanguage(null, ''), null)
})

test('an empty block never becomes a runner', () => {
  assert.equal(decideFenceLanguage('sql', ''), null)
})
