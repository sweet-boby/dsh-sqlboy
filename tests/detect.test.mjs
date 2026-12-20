import assert from 'node:assert/strict'
import { test } from 'node:test'
import { decideFenceLanguage, readLabel } from '../lib/client/detect.js'

test('the fence language comes from the heading, not the injected toolbar', () => {
  const card = { querySelector: () => ({
    firstElementChild: { querySelector: () => null, textContent: ' SQL ' },
    querySelector: () => ({ textContent: 'Run' }),
  }) }
  assert.equal(readLabel(card), 'sql')
})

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

test('SLS labels and unlabelled SLS queries are recognized', () => {
  assert.equal(decideFenceLanguage('sls', '* | select count(*) as cnt'), 'sls')
  assert.equal(decideFenceLanguage('sls-sql', 'level:ERROR | stats count(*)'), 'sls-sql')
  assert.equal(decideFenceLanguage('spl', "* | where status >= 500"), 'spl')
  assert.equal(decideFenceLanguage(null, '* | select count(*) as cnt'), 'sls')
  assert.equal(decideFenceLanguage('python', '* | select count(*) as cnt'), null)
})
