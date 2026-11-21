import assert from 'node:assert/strict'
import { test } from 'node:test'
import { applyView, EMPTY_VIEW, GridView } from '../lib/client/grid-view.js'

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
