import assert from 'node:assert/strict'
import { test } from 'node:test'
import { displayTimestamp, isTimestampColumn, timestampFormatter } from '../lib/client/timestamp.js'
import { GridView } from '../lib/client/grid-view.js'

const cell = text => ({ text, isNull: false })

test('time-like columns accept seconds and milliseconds but ordinary IDs do not', () => {
  const cells = [cell('1794970298'), cell('1794970298123'), { text: 'NULL', isNull: true }]
  assert.equal(isTimestampColumn('updated_at', cells), true)
  assert.equal(isTimestampColumn('eventTimestamp', cells), true)
  assert.equal(isTimestampColumn('account_id', cells), false)
  assert.equal(isTimestampColumn('updated_at', [...cells, cell('unknown')]), false)
  assert.equal(isTimestampColumn('updated_at', [cells[2], undefined]), false)
})

test('timestamp display uses the chosen time zone and preserves millisecond precision', () => {
  const formatter = timestampFormatter('Asia/Shanghai')
  assert.equal(displayTimestamp('1700000000', formatter), '2023-11-15 06:13:20')
  assert.equal(displayTimestamp('1700000000123', formatter), '2023-11-15 06:13:20.123')
  assert.equal(displayTimestamp('1700000000', timestampFormatter('UTC')), '2023-11-14 22:13:20')
  assert.equal(displayTimestamp('not a timestamp', formatter), 'not a timestamp')
})

test('date display toggles per column and resets with the result view', () => {
  const view = new GridView()
  view.toggleDate(2)
  view.toggleDate(4)
  view.toggleDate(2)
  assert.deepEqual(view.current.dates, [4])
  assert.equal(view.isActive, true)
  view.reset()
  assert.deepEqual(view.current.dates, [])
  assert.equal(view.isActive, false)
})
