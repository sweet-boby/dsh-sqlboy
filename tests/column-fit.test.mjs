import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  DEFAULT_COLUMN_FIT,
  fitColumnWidth,
  isNumericType,
  looksNumeric,
} from '../lib/domain/column-fit.js'

/** Every character is ten pixels wide, so a width decision is easy to read. */
const measure = text => text.length * 10

test('a column is as wide as its widest piece plus padding', () => {
  const width = fitColumnWidth({ name: 'id', type: 'bigint(20)', comment: '主键ID', values: ['7', '12345'] }, measure)
  // 'bigint(20)' is the longest piece at 100px, plus the default padding.
  assert.equal(width, 100 + DEFAULT_COLUMN_FIT.padding)
})

test('one long value does not own the column', () => {
  const long = 'x'.repeat(400)
  const capped = fitColumnWidth({ name: 'note', type: '', comment: '', values: [long] }, measure)
  assert.equal(capped, DEFAULT_COLUMN_FIT.max)
})

test('a comment widens a column but cannot define it', () => {
  const brief = fitColumnWidth({ name: 'a', type: '', comment: '短', values: ['1'] }, measure)
  const verbose = fitColumnWidth({ name: 'a', type: '', comment: '这是一个很长很长的注释', values: ['1'] }, measure)
  assert.ok(verbose >= brief)
  // Twice the name width is the ceiling a comment may reach.
  assert.ok(verbose <= Math.max(brief, measure('a') * 2 + DEFAULT_COLUMN_FIT.padding + 10), String(verbose))
  assert.ok(verbose < measure('这是一个很长很长的注释') + DEFAULT_COLUMN_FIT.padding)
})

test('widths stay inside the readable range', () => {
  assert.equal(fitColumnWidth({ name: '', type: '', comment: '', values: [] }, measure), DEFAULT_COLUMN_FIT.min)
  assert.equal(fitColumnWidth({ name: 'x'.repeat(100), type: '', comment: '', values: [] }, measure), DEFAULT_COLUMN_FIT.max)
})

test('nothing sampled still leaves room for the name', () => {
  const width = fitColumnWidth({ name: 'order_id', type: '', comment: '', values: [] }, measure)
  assert.equal(width, measure('order_id') + DEFAULT_COLUMN_FIT.padding)
})

test('declared numeric types align right', () => {
  for (const type of ['bigint(20)', 'int(11)', 'tinyint(1)', 'long', 'decimal(12,2)', 'double', 'year']) {
    assert.equal(isNumericType(type), true, type)
  }
  for (const type of ['varchar(32)', 'datetime', 'text', 'json', '']) {
    assert.equal(isNumericType(type), false, type)
  }
})

test('values decide alignment when the catalog has no type', () => {
  assert.equal(looksNumeric(['1', '-2', '3.5']), true)
  assert.equal(looksNumeric(['1', 'a']), false)
  assert.equal(looksNumeric(['1', '']), true)
  assert.equal(looksNumeric([]), false)
  assert.equal(looksNumeric(['', '']), false)
})
