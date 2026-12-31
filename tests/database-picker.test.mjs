import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { SearchablePicker, filterPickerOptions } from '../lib/client/searchable-picker.js'
import { dictionaryFor } from '../lib/client/i18n.js'

const defaultOption = { value: '', label: 'Connection default', showOnlyWithoutSearch: true }
const databases = [defaultOption, ...['app_db', 'event_system', 'marketing_App'].map(name => ({ value: name, label: name }))]
const connections = [
  { value: 'c1', label: 'Test', detail: 'qa.example.test:3306' },
  { value: 'c2', label: 'Development', detail: 'dev.example.test:3306' },
]

test('database search matches a partial name without changing case or order', () => {
  assert.deepEqual(filterPickerOptions(databases, '  APP  ').map(item => item.value), ['app_db', 'marketing_App'])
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
    items: databases, value: 'app_db', disabled: false, defaultOpen: true, onChange: () => {},
  }))
  assert.match(html, /aria-label="Database: app_db"/)
  assert.match(html, /<button[^>]*aria-label="Database: app_db"[^>]*aria-expanded="true"/)
  assert.match(html, /role="combobox"[^>]*aria-label="Search databases"/)
  assert.match(html, /role="option" aria-selected="false"[^>]*title="Connection default"/)
  assert.match(html, /role="option" aria-selected="true"[^>]*title="app_db"/)
  assert.doesNotMatch(html, /role="tablist"/)
})

test('filterPickerOptions scopes by category group and matches badges and group labels', () => {
  const mixed = [
    { value: 'mysql-1', label: 'Test DB', detail: 'db.example.test:3306', group: 'db', groupLabel: 'Databases', badge: 'MySQL', tone: 'db' },
    { value: 'sls:cn-beijing:logs', label: 'app-logs-prod', detail: 'prod logs', group: 'sls', groupLabel: 'Aliyun SLS', badge: 'cn-beijing', tone: 'sls' },
  ]
  assert.deepEqual(filterPickerOptions(mixed, '', 'db').map(item => item.value), ['mysql-1'])
  assert.deepEqual(filterPickerOptions(mixed, '', 'sls').map(item => item.value), ['sls:cn-beijing:logs'])
  assert.deepEqual(filterPickerOptions(mixed, 'cn-beijing').map(item => item.value), ['sls:cn-beijing:logs'])
  assert.deepEqual(filterPickerOptions(mixed, 'mysql').map(item => item.value), ['mysql-1'])
  assert.deepEqual(filterPickerOptions(mixed, 'sls').map(item => item.value), ['sls:cn-beijing:logs'])
})

test('grouped picker renders category tabs, sticky section headers, and tone badges', () => {
  const d = dictionaryFor('en')
  const mixed = [
    { value: 'mysql-1', label: 'Test DB', detail: 'db.example.test:3306', group: 'db', groupLabel: d.categoryDatabases, badge: 'MySQL', tone: 'db' },
    { value: 'sls:cn-beijing:logs', label: 'app-logs-prod', detail: 'prod logs', group: 'sls', groupLabel: d.categorySls, badge: 'cn-beijing', tone: 'sls' },
  ]
  const html = renderToStaticMarkup(createElement(SearchablePicker, {
    label: d.connection, placeholder: d.noConnections, searchLabel: d.searchConnections, noMatches: d.noMatchingConnections,
    allLabel: d.categoryAll, clearSearchLabel: d.clearSearch,
    items: mixed, value: 'mysql-1', disabled: false, defaultOpen: true, onChange: () => {},
  }))
  assert.match(html, /data-grouped="true"/)
  assert.match(html, /role="tablist"/)
  assert.match(html, /role="tab"[^>]*aria-selected="true"[^>]*>.*All.*2/)
  assert.match(html, /role="tab"[^>]*>.*Databases.*1/)
  assert.match(html, /role="tab"[^>]*>.*Aliyun SLS.*1/)
  assert.match(html, /class="dsb-db-group-head"/)
  assert.match(html, /dsb-db-badge[^>]*data-tone="info"[^>]*>MySQL<\/span>/)
  assert.match(html, /dsb-db-badge[^>]*data-tone="sls"[^>]*>cn-beijing<\/span>/)
})

test('3-way grouped picker supports DMS category, envBadge rendering, and envBadge search', () => {
  const d = dictionaryFor('en')
  const mixed = [
    { value: 'mysql-1', label: 'Test DB', detail: 'db.example.test:3306', group: 'db', groupLabel: d.categoryDatabases, badge: 'MySQL', tone: 'db' },
    { value: 'dms:1001:adb_mysql', label: 'orders-prod', detail: 'dms-prod.example.test:3306', group: 'dms', groupLabel: d.categoryDms, badge: 'ADB', envBadge: d.envProd, tone: 'dms' },
    { value: 'sls:cn-beijing:logs', label: 'app-logs-prod', detail: 'prod logs', group: 'sls', groupLabel: d.categorySls, badge: 'cn-beijing', tone: 'sls' },
  ]
  assert.deepEqual(filterPickerOptions(mixed, '', 'dms').map(item => item.value), ['dms:1001:adb_mysql'])
  assert.deepEqual(filterPickerOptions(mixed, 'prod', 'dms').map(item => item.value), ['dms:1001:adb_mysql'])
  assert.deepEqual(filterPickerOptions(mixed, 'adb').map(item => item.value), ['dms:1001:adb_mysql'])
  const html = renderToStaticMarkup(createElement(SearchablePicker, {
    label: d.connection, placeholder: d.noConnections, searchLabel: d.searchConnections, noMatches: d.noMatchingConnections,
    allLabel: d.categoryAll, clearSearchLabel: d.clearSearch,
    items: mixed, value: 'dms:1001:adb_mysql', disabled: false, defaultOpen: true, onChange: () => {},
  }))
  assert.match(html, /role="tab"[^>]*aria-selected="true"[^>]*>.*All.*3/)
  assert.match(html, /role="tab"[^>]*>.*Databases.*1/)
  assert.match(html, /role="tab"[^>]*>.*Aliyun DMS.*1/)
  assert.match(html, /role="tab"[^>]*>.*Aliyun SLS.*1/)
  assert.match(html, /class="dsb-db-option-badges"/)
  assert.match(html, /dsb-db-env-badge[^>]*data-tone="prod"[^>]*>PROD<\/span>/)
  assert.match(html, /dsb-db-badge[^>]*data-tone="dms"[^>]*>ADB<\/span>/)
})

test('extraGroups keeps the DMS tab visible with auth notice and refresh button when zero DMS targets load', () => {
  const d = dictionaryFor('en')
  const dbOnly = [
    { value: 'mysql-1', label: 'Test DB', detail: 'db.example.test:3306', group: 'db', groupLabel: d.categoryDatabases, badge: 'MySQL', tone: 'db' },
  ]
  const extraGroups = [{
    id: 'dms',
    label: d.categoryDms,
    tone: 'dms',
    notice: d.authRequired,
    actionLabel: d.refreshConnections,
    onAction: () => {},
  }]
  const allHtml = renderToStaticMarkup(createElement(SearchablePicker, {
    label: d.connection, placeholder: d.noConnections, searchLabel: d.searchConnections, noMatches: d.noMatchingConnections,
    allLabel: d.categoryAll, clearSearchLabel: d.clearSearch, extraGroups,
    items: dbOnly, value: 'mysql-1', disabled: false, defaultOpen: true, onChange: () => {},
  }))
  assert.match(allHtml, /data-grouped="true"/)
  assert.match(allHtml, /role="tab"[^>]*>.*Databases.*1/)
  assert.match(allHtml, /role="tab"[^>]*>.*Aliyun DMS.*data-warn="true">!</)
  assert.match(allHtml, /class="dsb-picker-notice"[^>]*>.*DMS login expired/)
  assert.match(allHtml, /dsb-picker-notice-btn[^>]*>Refresh connections<\/button>/)

  const dmsTabHtml = renderToStaticMarkup(createElement(SearchablePicker, {
    label: d.connection, placeholder: d.noConnections, searchLabel: d.searchConnections, noMatches: d.noMatchingConnections,
    allLabel: d.categoryAll, clearSearchLabel: d.clearSearch, extraGroups, initialGroup: 'dms',
    items: dbOnly, value: 'mysql-1', disabled: false, defaultOpen: true, onChange: () => {},
  }))
  assert.match(dmsTabHtml, /class="dsb-picker-notice"[^>]*>.*DMS login expired/)
  assert.doesNotMatch(dmsTabHtml, /class="dsb-db-empty"/)
})
