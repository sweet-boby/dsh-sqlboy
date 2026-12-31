import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { SqlPreview } from '../lib/client/sql-preview.js'

test('DDL highlights SQL tokens without interpreting database text as HTML', () => {
  const sql = "CREATE TABLE `events` (\n  `id` bigint(20) COMMENT '<script>说明</script>'\n);"
  const markup = renderToStaticMarkup(createElement(SqlPreview, { sql }))
  assert.match(markup, /class="tok-keyword">CREATE</)
  assert.match(markup, /class="tok-typeName">bigint</)
  assert.match(markup, /class="tok-number">20</)
  assert.match(markup, /class="tok-string">&#x27;&lt;script&gt;说明&lt;\/script&gt;&#x27;</)
  assert.equal(markup.replace(/<[^>]+>/g, '').replaceAll('&#x27;', "'").replaceAll('&lt;', '<').replaceAll('&gt;', '>'), sql)
})

test('SqlPreview emits empty inline column hint badges without altering copied text', () => {
  const sql = "INSERT INTO items (`name`, `count`) VALUES ('book', 3);"
  const markup = renderToStaticMarkup(createElement(SqlPreview, { sql, insertHints: true }))
  assert.match(markup, /class="dsb-insert-hint" data-hint="name" aria-hidden="true"><\/span>/)
  assert.match(markup, /class="dsb-insert-hint" data-hint="count" aria-hidden="true"><\/span>/)
  assert.equal(markup.replace(/<[^>]+>/g, '').replaceAll('&#x27;', "'"), sql)
})
