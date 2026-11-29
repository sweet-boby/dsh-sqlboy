import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  applyView,
  collectCrossFilteredDistinctValues,
  collectDistinctValues,
  computeSelectionStats,
  EMPTY_VIEW,
  filterDistinctValues,
  GridView,
  matchesCountQuery,
  parseCountQuery,
  sortDistinctValues,
} from '../lib/client/grid-view.js'

const cell = text => ({ text, isNull: text === 'NULL' })
const rows = [
  [cell('2'), cell('b')],
  [cell('10'), cell('a')],
  [cell('NULL'), cell('c')],
]

test('an untouched view keeps result order', () => {
  assert.deepEqual(applyView(rows, EMPTY_VIEW), rows)
})

test('sorting is numeric when the column holds numbers, NULL last either way', () => {
  const ascending = applyView(rows, { ...EMPTY_VIEW, sort: { index: 0, direction: 'asc' } })
  assert.deepEqual(ascending.map(row => row[0].text), ['2', '10', 'NULL'])
  const descending = applyView(rows, { ...EMPTY_VIEW, sort: { index: 0, direction: 'desc' } })
  assert.deepEqual(descending.map(row => row[0].text), ['10', '2', 'NULL'])
})

test('text columns sort by text', () => {
  const sorted = applyView(rows, { ...EMPTY_VIEW, sort: { index: 1, direction: 'asc' } })
  assert.deepEqual(sorted.map(row => row[1].text), ['a', 'b', 'c'])
})

test('sorting never reorders the result it was given', () => {
  const source = rows.map(row => [...row])
  applyView(source, { ...EMPTY_VIEW, sort: { index: 0, direction: 'asc' } })
  assert.deepEqual(source.map(row => row[0].text), ['2', '10', 'NULL'])
})

test('a filter keeps rows that contain the needle, case-insensitively', () => {
  const filtered = applyView(rows, { ...EMPTY_VIEW, filter: { index: 1, text: 'B' } })
  assert.deepEqual(filtered.map(row => row[1].text), ['b'])
})

test('a filter can find NULL rows by name', () => {
  const filtered = applyView(rows, { ...EMPTY_VIEW, filter: { index: 0, text: 'null' } })
  assert.equal(filtered.length, 1)
})

test('the view tracks order, filter, and hidden columns', () => {
  const view = new GridView()
  assert.equal(view.isActive, false)
  view.setSort(0, 'desc')
  assert.deepEqual(view.current.sort, { index: 0, direction: 'desc' })
  view.setFilter(1, '  b  ')
  assert.deepEqual(view.current.filter, { index: 1, text: 'b' })
  view.setFilter(1, '   ')
  assert.equal(view.current.filter, null)
  view.hide(2)
  view.hide(2)
  assert.deepEqual(view.current.hidden, [2])
  assert.equal(view.isHidden(2), true)
  view.showAll()
  assert.deepEqual(view.current.hidden, [])
  view.setSort(1, null)
  assert.equal(view.current.sort, null)
  view.reset()
  assert.equal(view.isActive, false)
})

test('multi-column structured filters support operators, distinct values, AND/OR logic, and quick search', () => {
  const data = [
    [cell('10'), cell('alpha'), cell('2026-01-01')],
    [cell('25'), cell('beta'), cell('2026-02-01')],
    [cell('50'), cell('gamma'), cell('NULL')],
    [cell('100'), cell('alphanumeric'), cell('2026-03-01')],
  ]
  const view = new GridView()
  view.setColumnOperatorFilter(0, 'between', '15', '60')
  assert.deepEqual(applyView(data, view.current).map(r => r[0].text), ['25', '50'])

  view.setColumnOperatorFilter(2, 'is_null')
  assert.deepEqual(applyView(data, view.current).map(r => r[0].text), ['50'])

  view.setFilterLogic('or')
  assert.deepEqual(applyView(data, view.current).map(r => r[0].text), ['25', '50'])

  view.clearFilters()
  view.setColumnValueFilter(1, ['alpha', 'gamma'])
  assert.deepEqual(applyView(data, view.current).map(r => r[1].text), ['alpha', 'gamma'])

  view.clearFilters()
  view.setColumnOperatorFilter(1, 'regex', '^alpha')
  assert.deepEqual(applyView(data, view.current).map(r => r[1].text), ['alpha', 'alphanumeric'])

  view.clearFilters()
  view.setQuickSearch('BETA')
  assert.deepEqual(applyView(data, view.current).map(r => r[1].text), ['beta'])
})

test('multi-column sorting and column pinning preserve priority and immutability', () => {
  const data = [
    [cell('b'), cell('10')],
    [cell('a'), cell('20')],
    [cell('a'), cell('5')],
    [cell('b'), cell('3')],
  ]
  const view = new GridView()
  view.toggleSort(0, false)
  view.toggleSort(1, true)
  assert.deepEqual(view.current.sorts, [
    { index: 0, direction: 'asc' },
    { index: 1, direction: 'asc' },
  ])
  const sorted = applyView(data, view.current)
  assert.deepEqual(sorted.map(r => `${r[0].text}:${r[1].text}`), ['a:5', 'a:20', 'b:3', 'b:10'])

  view.togglePin(1)
  assert.equal(view.isPinned(1), true)
  view.togglePin(1)
  assert.equal(view.isPinned(1), false)
})

test('collectDistinctValues counts frequencies and computeSelectionStats aggregates numeric cells', () => {
  const data = [
    [cell('10'), cell('x')],
    [cell('20'), cell('x')],
    [cell('NULL'), cell('y')],
    [cell('30'), cell('NULL')],
  ]
  const distinct = collectDistinctValues(data, 1)
  assert.equal(distinct.totalDistinct, 3)
  assert.equal(distinct.truncated, false)
  assert.deepEqual(distinct.items, [
    { value: 'x', count: 2 },
    { value: 'y', count: 1 },
    { value: null, count: 1 },
  ])
  const stats = computeSelectionStats([data[0][0], data[1][0], data[2][0], data[3][0]])
  assert.deepEqual(stats, {
    count: 4,
    nonNullCount: 3,
    nullCount: 1,
    numericCount: 3,
    sum: 60,
    avg: 20,
    min: 10,
    max: 30,
  })
})

test('parseCountQuery and matchesCountQuery handle DBX count filter syntax', () => {
  assert.deepEqual(parseCountQuery('>1'), { operator: '>', value: 1 })
  assert.deepEqual(parseCountQuery('=1'), { operator: '=', value: 1 })
  assert.deepEqual(parseCountQuery('>= 3'), { operator: '>=', value: 3 })
  assert.deepEqual(parseCountQuery('count!=2'), { operator: '!=', value: 2 })
  assert.deepEqual(parseCountQuery('数量 <= 5'), { operator: '<=', value: 5 })
  assert.equal(parseCountQuery('alice'), null)
  assert.equal(parseCountQuery('>abc'), null)

  assert.equal(matchesCountQuery(2, { operator: '>', value: 1 }), true)
  assert.equal(matchesCountQuery(1, { operator: '>', value: 1 }), false)
  assert.equal(matchesCountQuery(1, { operator: '=', value: 1 }), true)
  assert.equal(matchesCountQuery(3, { operator: '!=', value: 2 }), true)
})

test('sortDistinctValues and filterDistinctValues sort numerically/by-count and filter by text or count', () => {
  const items = [
    { value: '10', count: 1 },
    { value: '2', count: 3 },
    { value: null, count: 2 },
  ]
  assert.deepEqual(
    sortDistinctValues(items, 'value', 'asc').map(item => item.value),
    ['2', '10', null],
  )
  assert.deepEqual(
    sortDistinctValues(items, 'count', 'desc').map(item => item.value),
    ['2', null, '10'],
  )
  assert.deepEqual(
    filterDistinctValues(items, '>1').map(item => item.value),
    ['2', null],
  )
  assert.deepEqual(
    filterDistinctValues(items, 'null').map(item => item.value),
    [null],
  )
})

test('cross-filtered distinct values reflect other filters and retain selected zero-count items', () => {
  const data = [
    [cell('prod'), cell('ok')],
    [cell('prod'), cell('ok')],
    [cell('dev'), cell('fail')],
    [cell('dev'), cell('warn')],
  ]
  const view = new GridView()
  view.setColumnValueFilter(0, ['prod'])
  view.setColumnValueFilter(1, ['ok', 'fail'])

  const col1 = collectCrossFilteredDistinctValues(data, view.current, 1)
  assert.deepEqual(col1.items, [
    { value: 'ok', count: 2 },
    { value: 'fail', count: 0 },
  ])
})

test('replaceConditionFilters, disabled rules, and AND-ed local value filters alongside OR conditions', () => {
  const data = [
    [cell('1'), cell('prod'), cell('alpha')],
    [cell('2'), cell('prod'), cell('beta')],
    [cell('3'), cell('dev'), cell('alpha')],
    [cell('4'), cell('dev'), cell('gamma')],
  ]
  const view = new GridView()
  view.setColumnValueFilter(1, ['prod'])
  view.replaceConditionFilters([
    { index: 2, operator: 'eq', value: 'alpha' },
    { index: 2, operator: 'eq', value: 'gamma' },
  ], 'or')

  // Local value filter (col 1 = prod) MUST still AND with the OR condition group (col 2 = alpha OR gamma)
  assert.deepEqual(applyView(data, view.current).map(r => r[0].text), ['1'])
  assert.equal(view.activeFilterCount, 3)

  // Disabling the first condition leaves only col 2 = gamma, which has no prod row
  const firstCond = view.conditionFilters()[0]
  assert.ok(firstCond)
  view.toggleFilterEnabled(firstCond.id)
  assert.deepEqual(applyView(data, view.current).map(r => r[0].text), [])
  assert.equal(view.activeFilterCount, 2)

  // Clearing local value filters keeps condition rules intact
  view.clearValueFilters()
  assert.deepEqual(applyView(data, view.current).map(r => r[0].text), ['4'])
})
