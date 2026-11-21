import assert from 'node:assert/strict'
import { test } from 'node:test'
import { cellJsonSegments, formatCellJson } from '../lib/client/cell-json.js'

test('indents valid containers without changing large numbers, escapes, or repeated keys', () => {
  assert.equal(formatCellJson('{"id":2112184919972122625,"id":-0,"data":[1e999,"a\\n,b",{}]}'), [
    '{', '  "id": 2112184919972122625,', '  "id": -0,', '  "data": [', '    1e999,',
    '    "a\\n,b",', '    {}', '  ]', '}',
  ].join('\n'))
})

test('accepts wrapped containers and typed JSON scalars but leaves ordinary text untouched', () => {
  assert.equal(formatCellJson(JSON.stringify('[1,2]')), '[\n  1,\n  2\n]')
  assert.equal(formatCellJson('123', 'JSONB'), '123')
  assert.equal(formatCellJson('123', 'text'), null)
  assert.equal(formatCellJson('"ordinary text"', 'text'), null)
})

test('highlighting distinguishes keys, strings, numbers, and literals without changing formatted text', () => {
  const formatted = formatCellJson(String.raw`{"text":"<b>\"x</b>","id":2112184919972122625,"ok":true,"none":null}`)
  const segments = [...cellJsonSegments(formatted)]
  assert.equal(segments.map(segment => segment.text).join(''), formatted)
  assert.deepEqual(segments.filter(segment => segment.kind).map(segment => segment.kind),
    ['key', 'string', 'key', 'number', 'key', 'literal', 'key', 'literal'])
})

test('invalid, truncated, or deeply nested payloads stay raw', () => {
  assert.equal(formatCellJson('{"x":1,}', 'json'), null)
  assert.equal(formatCellJson('{"x":', 'json'), null)
  assert.equal(formatCellJson(JSON.stringify('{"x":')), null)
  assert.equal(formatCellJson('['.repeat(65) + ']'.repeat(65)), null)
})
