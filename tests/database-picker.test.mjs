import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { DatabasePicker, filterDatabases } from '../lib/client/database-picker.js'
import { dictionaryFor } from '../lib/client/i18n.js'

const databases = ['genesis', 'event_system', 'marketing_Genesis', 'report_dw']

test('database search matches a partial name without changing case or order', () => {
  assert.deepEqual(filterDatabases(databases, '  GEN  '), ['genesis', 'marketing_Genesis'])
  assert.deepEqual(filterDatabases(databases, 'system'), ['event_system'])
})

test('a blank search restores all databases and a miss returns none', () => {
  assert.deepEqual(filterDatabases(databases, '  '), databases)
  assert.deepEqual(filterDatabases(databases, 'absent'), [])
})

test('the picker offers the connection default and marks the current database', () => {
  const html = renderToStaticMarkup(createElement(DatabasePicker, {
    copy: dictionaryFor('en'), databases, value: 'genesis', loading: false, disabled: false,
    onChange: () => {},
  }))
  assert.match(html, /aria-label="Database: genesis"/)
  assert.match(html, /role="combobox"[^>]*aria-label="Search databases"/)
  assert.match(html, /role="option" aria-selected="false"[^>]*title="Connection default"/)
  assert.match(html, /role="option" aria-selected="true"[^>]*title="genesis"/)
})
