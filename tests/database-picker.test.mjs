import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { SearchablePicker, filterPickerOptions } from '../lib/client/searchable-picker.js'
import { dictionaryFor } from '../lib/client/i18n.js'

const defaultOption = { value: '', label: 'Connection default', showOnlyWithoutSearch: true }
const databases = [defaultOption, ...['genesis', 'event_system', 'marketing_Genesis'].map(name => ({ value: name, label: name }))]
const connections = [
  { value: 'c1', label: 'Test', detail: 'qa.example.test:3306' },
  { value: 'c2', label: 'Development', detail: 'dev.example.test:3306' },
]

test('database search matches a partial name without changing case or order', () => {
  assert.deepEqual(filterPickerOptions(databases, '  GEN  ').map(item => item.value), ['genesis', 'marketing_Genesis'])
  assert.deepEqual(filterPickerOptions(databases, 'system').map(item => item.value), ['event_system'])
})

test('a blank search restores the default database, which is not a named search result', () => {
  assert.deepEqual(filterPickerOptions(databases, '  '), databases)
  assert.deepEqual(filterPickerOptions(databases, 'default'), [])
})

test('connection search matches the display name or host and keeps the connection ID', () => {
  assert.deepEqual(filterPickerOptions(connections, 'develop').map(item => item.value), ['c2'])
  assert.deepEqual(filterPickerOptions(connections, 'QA.EXAMPLE').map(item => item.value), ['c1'])
  assert.deepEqual(filterPickerOptions(connections, 'absent'), [])
})

test('the database picker offers the connection default and marks the current database', () => {
  const d = dictionaryFor('en')
  const html = renderToStaticMarkup(createElement(SearchablePicker, {
    label: d.database, placeholder: d.defaultDatabase, searchLabel: d.searchDatabases, noMatches: d.noMatchingDatabases,
    items: databases, value: 'genesis', disabled: false, onChange: () => {},
  }))
  assert.match(html, /aria-label="Database: genesis"/)
  assert.match(html, /role="combobox"[^>]*aria-label="Search databases"/)
  assert.match(html, /role="option" aria-selected="false"[^>]*title="Connection default"/)
  assert.match(html, /role="option" aria-selected="true"[^>]*title="genesis"/)
})
