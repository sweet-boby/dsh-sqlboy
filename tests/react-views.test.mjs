import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { dictionaryFor } from '../lib/client/i18n.js'
import { CardView } from '../lib/client/card-view.js'
import { ResultToolbar } from '../lib/client/result-view.js'

const copy = dictionaryFor('en')
const noop = () => {}
function render(state, extra = {}) {
  return renderToStaticMarkup(createElement(ResultToolbar, {
    copy, state, title: state === 'busy' ? copy.running : '8 rows', summary: '',
    view: 'table', info: true, hasCatalog: true, canReset: true, copyState: 'idle',
    onView: noop, onInfo: noop, onReset: noop, onCopy: noop, ...extra,
  }))
}

test('the editor precedes the compact run bar, and results follow it', () => {
  for (const open of [false, true]) {
    const html = renderToStaticMarkup(createElement(CardView, {
      copy, open, modified: false, label: 'sql', connection: '', database: '', targets: [], databases: [],
      chip: 'SELECT · read-only', editorHost: noop, modeButton: noop, resultHost: noop,
    }))
    assert.match(html, /<section class="dsb-editor".*<div class="dsb-bar".*<\/div><div><\/div>$/)
    assert.match(html, /<select[^>]*aria-label="Connection"/)
    assert.match(html, /<button[^>]*aria-label="Database: Connection default"/)
    assert.match(html, open ? />Original<\/button>/ : />Edit<\/button>/)
    assert.doesNotMatch(html, open ? />Edit<\/button>/ : />Original<\/button>/)
  }
})

test('an in-flight result announces progress without actions for the previous result', () => {
  const html = render('busy')
  assert.match(html, /role="status"[^>]*>.*Running/)
  assert.doesNotMatch(html, /<button|<select/)
})

test('the selected result view and copy failures are exposed alongside result actions', () => {
  const html = render('ok', { view: 'json', summary: 'took 34 ms', copyState: 'failed' })
  assert.match(html, /8 rows/)
  assert.match(html, /took 34 ms/)
  assert.match(html, /data-view="json" aria-pressed="true"/)
  assert.match(html, /aria-label="Copy format"/)
  assert.match(html, /Could not write to clipboard/)
  assert.doesNotMatch(html, />Column info</)
})
