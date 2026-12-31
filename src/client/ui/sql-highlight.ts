/**
 * Shared CodeMirror 6 SQL syntax highlight style and base theme tokens.
 *
 * Token colors bind to the DSH Host's `--shiki-token-*` variables with vivid
 * neutral fallbacks so every SQL surface (inline card editor, change-order
 * editors, and read-only previews) shares one visual palette in light and dark
 * themes.
 *
 * @module dsh-sqlboy/client/ui/sql-highlight
 */

import { HighlightStyle } from '@codemirror/language'
import type { EditorView } from '@codemirror/view'
import { tags } from '@lezer/highlight'

type ThemeSpec = Parameters<typeof EditorView.theme>[0]

/** CodeMirror SQL highlight style synced with the Host's shiki token variables. */
export const SQL_HIGHLIGHT = HighlightStyle.define([
  { tag: [tags.keyword, tags.operatorKeyword, tags.modifier], color: 'var(--shiki-token-keyword, #d6336c)' },
  { tag: [tags.string, tags.special(tags.string)], color: 'var(--shiki-token-string, #2f9e44)' },
  { tag: [tags.number, tags.bool, tags.null], color: 'var(--shiki-token-constant, #1c7ed6)' },
  { tag: [tags.comment, tags.lineComment, tags.blockComment], color: 'var(--shiki-token-comment, #868e96)', fontStyle: 'italic' },
  { tag: [tags.typeName, tags.standard(tags.name)], color: 'var(--shiki-token-function, #6741d9)' },
  { tag: [tags.operator, tags.punctuation, tags.paren, tags.bracket], color: 'var(--shiki-token-punctuation, #495057)' },
  { tag: [tags.special(tags.name), tags.labelName], color: 'var(--shiki-token-parameter, #e8590c)' },
])

/** Shared CodeMirror visual theme specification for SQL editing surfaces. */
export const SQL_BASE_THEME_SPEC: ThemeSpec = {
  '&': {
    backgroundColor: 'transparent',
    color: 'var(--shiki-foreground, var(--dsw-alias-label-primary, #1b1b1f))',
    font: 'var(--dsw-font-markdown-code-block, 12px/1.6 ui-monospace, SFMono-Regular, Menlo, monospace)',
  },
  '&.cm-focused': { outline: 'none' },
  '.cm-scroller': {
    fontFamily: 'inherit',
    lineHeight: 'inherit',
    overflow: 'auto',
  },
  '.cm-content': { caretColor: 'var(--dsw-alias-brand-primary, #4d6bfe)' },
  '.cm-gutters': {
    backgroundColor: 'transparent',
    border: 'none',
    color: 'var(--dsw-alias-label-tertiary, #80848e)',
  },
  '.cm-activeLine': { backgroundColor: 'rgba(128,132,142,.07)' },
  '.cm-activeLineGutter': { backgroundColor: 'transparent', color: 'var(--dsw-alias-label-secondary, #4a4d57)' },
  '.cm-cursor': { borderLeftColor: 'var(--dsw-alias-brand-primary, #4d6bfe)', borderLeftWidth: '2px' },
  '&.cm-focused .cm-selectionBackground, .cm-selectionBackground, ::selection': {
    backgroundColor: 'rgba(77,107,254,.18) !important',
  },
  '.cm-matchingBracket': { backgroundColor: 'rgba(77,107,254,.16)', outline: 'none' },
}
