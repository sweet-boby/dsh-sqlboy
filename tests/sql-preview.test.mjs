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
