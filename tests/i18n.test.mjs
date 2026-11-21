import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  dictionaryFor, failureDetail, failureHeadline, failureHint, fill, translate,
} from '../lib/client/i18n.js'

test('a Chinese locale selects Chinese copy, everything else selects English', () => {
  assert.equal(translate(dictionaryFor('zh'), 'run'), '运行')
  assert.equal(translate(dictionaryFor('zh-CN'), 'run'), '运行')
  assert.equal(translate(dictionaryFor('en-US'), 'run'), 'Run')
  assert.equal(translate(dictionaryFor('fr'), 'run'), 'Run')
})

test('templates fill their placeholders', () => {
  const zh = dictionaryFor('zh')
  assert.equal(fill(zh.statementLimit, { count: '2', limit: '1' }), '本块 2 条语句，上限 1 条：用鼠标选中一条再运行')
  assert.equal(fill('{a}-{b}', { a: '1' }), '1-{b}')
})

test('failure headlines come from the dictionary and never leak English prose', () => {
  const zh = dictionaryFor('zh')
  assert.equal(failureHeadline(zh, 'read-only-blocked'), '只读模式只放行 SELECT 类语句')
  assert.equal(failureHeadline(zh, 'unauthorized'), '请求被拒绝，刷新页面后重试')
  assert.equal(failureHeadline(zh, 'something-new'), zh.error)
})

test('only verbatim external text survives as detail', () => {
  const zh = dictionaryFor('zh')
  assert.equal(failureDetail(zh, 'read-only-blocked', '', 1), '')
  assert.equal(failureDetail(zh, 'gateway-error', 'connection closed', 1), 'connection closed')
  assert.equal(failureDetail(zh, 'too-many-statements', '3', 1), '本块 3 条语句，上限 1 条：用鼠标选中一条再运行')
  assert.equal(failureDetail(zh, 'tool-unavailable', 'tools', 1), '')
  assert.equal(failureDetail(zh, 'tool-unavailable', 'mcp__dbx__dbx_execute_query', 1), 'mcp__dbx__dbx_execute_query')
})

test('selection and column copy exist in both languages', () => {
  const zh = dictionaryFor('zh')
  const en = dictionaryFor('en')
  assert.equal(zh.runSelection, '运行选中语句')
  assert.equal(en.runSelection, 'Run selected statement')
  assert.equal(zh.columnComment, '注释')
  assert.equal(en.columnComment, 'Comment')
  assert.equal(zh.resetView, '重置视图')
  assert.equal(en.resetView, 'Reset view')
  assert.equal(fill(zh.filterSummary, { shown: '2', total: '9' }), '筛选中 2/9 行')
  assert.equal(fill(en.hiddenSummary, { count: '2' }), '2 columns hidden')
})

test('edit-mode copy exists in both languages', () => {
  const zh = dictionaryFor('zh')
  const en = dictionaryFor('en')
  assert.equal(zh.edit, '编辑')
  assert.equal(zh.showOriginal, '原文')
  assert.equal(zh.revert, '还原')
  assert.equal(en.edit, 'Edit')
  assert.equal(en.showOriginal, 'Original')
  assert.equal(en.revert, 'Revert')
})

test('fixable server errors come with a next step', () => {
  const zh = dictionaryFor('zh')
  assert.equal(failureHint(zh, "ERROR 1046 (3D000): No database selected"), zh.needsDatabase)
  assert.equal(failureHint(zh, "ERROR 1146 (42S02): Table 'a.b' doesn't exist"), zh.unknownTable)
  assert.equal(failureHint(zh, 'connection closed'), '')
})
