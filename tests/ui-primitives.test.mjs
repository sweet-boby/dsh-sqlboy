import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { dictionaryFor } from '../lib/client/i18n.js'
import { FilterBuilderView } from '../lib/client/grid-filter-builder.js'
import { RecordDialogContent } from '../lib/client/record-dialog.js'
import { COMPILED_CSS } from '../lib/client/styles.generated.js'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import {
  Badge,
  Button,
  Checkbox,
  DialogShell,
  DropdownMenu,
  NumberStepper,
  Popover,
  SegmentedControl,
  Select,
  SqlCodeEditor,
  TooltipProvider,
} from '../lib/client/ui/index.js'

const copy = dictionaryFor('en')
const noop = () => {}

test('Button and Badge render semantic data attributes and loading spinner', () => {
  const btn = renderToStaticMarkup(createElement(Button, {
    variant: 'dms',
    size: 'md',
    loading: true,
    children: 'Submit',
  }))
  assert.match(btn, /data-variant="dms"/)
  assert.match(btn, /data-size="md"/)
  assert.match(btn, /data-loading="true"/)
  assert.match(btn, /disabled=""/)
  assert.match(btn, /dsb-spinner-invert/)

  const badge = renderToStaticMarkup(createElement(Badge, {
    tone: 'prod',
    size: 'xs',
    mono: true,
    dot: true,
    children: 'PROD',
  }))
  assert.match(badge, /data-tone="prod"/)
  assert.match(badge, /data-mono="true"/)
  assert.match(badge, /dsb-ui-badge-dot/)
})

test('SegmentedControl supports both pressed toggle groups and accessible tablists', () => {
  const toggleHtml = renderToStaticMarkup(createElement(SegmentedControl, {
    ariaLabel: 'View',
    value: 'json',
    itemDataAttr: 'view',
    options: [
      { value: 'table', label: 'Table' },
      { value: 'json', label: 'JSON' },
    ],
    onValueChange: noop,
  }))
  assert.match(toggleHtml, /role="group"/)
  assert.match(toggleHtml, /aria-pressed="true"[^>]*data-view="json"/)

  const tabHtml = renderToStaticMarkup(createElement(SegmentedControl, {
    mode: 'tabs',
    ariaLabel: 'Tabs',
    value: 'mine',
    options: [
      { value: 'create', label: 'New' },
      { value: 'mine', label: 'Mine', count: 12, warn: true },
    ],
    onValueChange: noop,
  }))
  assert.match(tabHtml, /role="tablist"/)
  assert.match(tabHtml, /role="tab"[^>]*aria-selected="true"[^>]*>.*Mine.*data-warn="true">12/)
})

test('NumberStepper renders custom decrement/increment buttons and disables decrement at min', () => {
  const html = renderToStaticMarkup(createElement(NumberStepper, {
    value: '1',
    min: 1,
    suffix: 'rows',
    ariaLabel: 'Estimated rows',
    onValueChange: noop,
  }))
  assert.match(html, /dsb-ui-stepper/)
  assert.match(html, /inputMode="numeric"/)
  assert.match(html, /aria-label="Decrease" disabled=""/)
  assert.match(html, /aria-label="Increase"/)
  assert.match(html, /dsb-ui-stepper-suffix[^>]*>rows</)
  assert.doesNotMatch(html, /type="number"/)
})

test('Checkbox, Select (with empty-string sentinel), and DropdownMenu render accessible Radix markup', () => {
  const cbHtml = renderToStaticMarkup(createElement(Checkbox, {
    checked: true,
    ariaLabel: 'Enabled',
    onCheckedChange: noop,
  }))
  assert.match(cbHtml, /role="checkbox"/)
  assert.match(cbHtml, /aria-checked="true"/)
  assert.match(cbHtml, /data-state="checked"/)

  const selectHtml = renderToStaticMarkup(createElement(Select, {
    value: '',
    ariaLabel: 'Database',
    options: [
      { value: '', label: 'Connection default' },
      { value: 'orders', label: 'orders' },
    ],
    onValueChange: noop,
  }))
  assert.match(selectHtml, /role="combobox"/)
  assert.match(selectHtml, /Connection default/)

  const menuHtml = renderToStaticMarkup(createElement(DropdownMenu, {
    trigger: createElement(Button, { children: 'Export' }),
    items: [{ id: 'csv', label: 'CSV', onSelect: noop }],
  }))
  assert.match(menuHtml, /aria-haspopup="menu"/)
  assert.match(menuHtml, /Export/)
})

test('SqlCodeEditor renders syntax-highlighted SQL tokens during SSR and placeholder when empty', () => {
  const sql = "UPDATE users SET status = 1 WHERE name = 'alice'; -- comment"
  const html = renderToStaticMarkup(createElement(SqlCodeEditor, {
    value: sql,
    ariaLabel: 'Change SQL',
    error: true,
  }))
  assert.match(html, /data-code-editor="sql"/)
  assert.match(html, /data-error="true"/)
  assert.match(html, /class="tok-keyword">UPDATE</)
  assert.match(html, /class="tok-number">1</)
  assert.match(html, /class="tok-string">&#x27;alice&#x27;</)
  assert.match(html, /class="tok-comment">-- comment</)

  const emptyHtml = renderToStaticMarkup(createElement(SqlCodeEditor, {
    value: '',
    placeholder: 'Write SQL here',
    ariaLabel: 'Change SQL',
  }))
  assert.match(emptyHtml, /dsb-ui-code-editor-placeholder[^>]*>Write SQL here</)

  const insertHtml = renderToStaticMarkup(createElement(SqlCodeEditor, {
    value: "INSERT INTO t (a, b) VALUES ('x', 1);",
    ariaLabel: 'Insert SQL',
  }))
  assert.match(insertHtml, /class="dsb-insert-hint" data-hint="a" aria-hidden="true"><\/span>/)
  assert.match(insertHtml, /class="dsb-insert-hint" data-hint="b" aria-hidden="true"><\/span>/)
})

test('DialogShell, FilterBuilderView, and RecordDialogContent render cleanly without native controls', () => {
  const shell = renderToStaticMarkup(createElement(DialogShell, {
    title: 'Inspector',
    closeLabel: 'Close',
    onClose: noop,
    children: createElement('p', null, 'Body'),
  }))
  assert.match(shell, /role="dialog"/)
  assert.match(shell, /aria-modal="true"/)
  assert.match(shell, /Inspector/)

  const fb = renderToStaticMarkup(createElement(FilterBuilderView, {
    columns: ['id', 'status'],
    conditionFilters: [{ id: '1', index: 1, operator: 'eq', value: 'active' }],
    valueFilters: [{ id: '2', index: 0, operator: 'in_values', values: ['1', '2'] }],
    logic: 'and',
    copy,
    onApply: noop,
    onClearValueFilter: noop,
    onClearAllValueFilters: noop,
    onEditValueFilter: noop,
    onCancel: noop,
  }))
  assert.match(fb, /role="checkbox"/)
  assert.match(fb, /role="combobox"[^>]*aria-label="Name"/)
  assert.match(fb, /role="combobox"[^>]*aria-label="Operator"/)
  assert.match(fb, /value="active"/)

  const record = renderToStaticMarkup(createElement(RecordDialogContent, {
    copy,
    rowIndex: 0,
    totalRows: 3,
    fields: [
      { columnName: 'id', type: 'bigint', comment: 'PK comment', primaryKey: true, nullable: false, extra: 'auto_increment', isNull: false, rawText: '42', displayText: '42' },
      { columnName: 'meta', type: 'json', comment: '', isNull: false, rawText: '{"k":1}', displayText: '{"k":1}' },
      { columnName: 'deleted_at', type: 'datetime', comment: '', isNull: true, rawText: '', displayText: 'NULL' },
    ],
    onPrev: noop,
    onNext: noop,
    onCopyRow: noop,
    onCopyValue: noop,
    onClose: noop,
  }))
  assert.match(record, /role="dialog"/)
  assert.match(record, />PK</)
  assert.match(record, /PK comment/)
  assert.match(record, /auto_increment/)
  assert.match(record, /dsb-json-key/)
  assert.match(record, /dsb-json-number/)
  assert.match(record, /NULL/)
})

test('Popover with triggerTooltip preserves aria-expanded on the real button and no UI portal uses legacy dsb-pop', () => {
  const html = renderToStaticMarkup(createElement(TooltipProvider, null,
    createElement(Popover, {
      trigger: createElement('button', { type: 'button', 'aria-label': 'Pick target' }, 'Target'),
      triggerTooltip: 'Choose a database connection',
      children: createElement('div', null, 'Panel'),
    }),
  ))
  assert.match(html, /<button[^>]*aria-label="Pick target"[^>]*aria-expanded="false"/)

  const uiDir = new URL('../src/client/ui/', import.meta.url)
  for (const name of readdirSync(uiDir)) {
    if (!/\.(?:ts|tsx)$/.test(name)) continue
    const content = readFileSync(join(uiDir.pathname, name), 'utf8')
    assert.doesNotMatch(content, /\bdsb-pop\b/, `${name} must not attach legacy .dsb-pop to Radix portals`)
  }
})

test('dialog body children resist flex shrinking and My Orders list scrolls cleanly', () => {
  assert.match(COMPILED_CSS, /\.dsb-ui-dialog-body>\*\{[^}]*flex-shrink:0/)

  const orderListRule = COMPILED_CSS.match(/\.dsb-order-list\{[^}]+\}/)?.[0] ?? ''
  assert.match(orderListRule, /overflow-y:auto/)
  assert.doesNotMatch(orderListRule, /overflow:hidden/)

  const orderListRowRule = COMPILED_CSS.match(/\.dsb-order-list-row\{[^}]+\}/)?.[0] ?? ''
  assert.match(orderListRowRule, /flex:none/)

  const orderListFlexRule = COMPILED_CSS.match(/\.dsb-ui-dialog-body>\.dsb-order-list\{[^}]+\}/)?.[0] ?? ''
  assert.match(orderListFlexRule, /min-height:min\(240px,\s*40dvh\)/)

  const tableDialogBodyRule = COMPILED_CSS.match(/\.dsb-table-dialog-body-wrap>\.dsb-table-dialog-body\{[^}]+\}/)?.[0] ?? ''
  assert.match(tableDialogBodyRule, /min-height:0/)

  const hintBeforeRule = COMPILED_CSS.match(/\.dsb-insert-hint(?::before|::before)\{[^}]+\}/)?.[0] ?? ''
  assert.match(hintBeforeRule, /content:attr\(data-hint\)/)

  const hintedPreRule = COMPILED_CSS.match(/\.dsb-hinted-pre\{[^}]+\}/)?.[0] ?? ''
  assert.match(hintedPreRule, /white-space:pre/)
  assert.match(hintedPreRule, /overflow-x:auto/)

  assert.match(COMPILED_CSS, /::-webkit-scrollbar/)
  assert.match(COMPILED_CSS, /\[data-dsb-panning=true\]/)
})
