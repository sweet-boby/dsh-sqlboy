/**
 * Reusable CodeMirror 6 SQL editor component with syntax highlighting, line
 * numbers, active-line highlight, bracket matching, and an SSR-safe
 * syntax-highlighted fallback for Node tests.
 *
 * @module dsh-sqlboy/client/ui/sql-code-editor
 */

import { closeBrackets, closeBracketsKeymap } from '@codemirror/autocomplete'
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands'
import { MySQL } from '@codemirror/lang-sql'
import { bracketMatching, indentOnInput, syntaxHighlighting } from '@codemirror/language'
import { Compartment, EditorState, Prec } from '@codemirror/state'
import {
  drawSelection,
  EditorView,
  highlightActiveLine,
  highlightActiveLineGutter,
  keymap,
  lineNumbers,
  placeholder as placeholderExt,
} from '@codemirror/view'
import { useEffect, useRef, useState } from 'react'
import { SqlPreview } from '../sql-preview.js'
import { cn } from './cn.js'
import { attachMouseHorizontalScroll } from './mouse-scroll.js'
import { SQL_BASE_THEME_SPEC, SQL_HIGHLIGHT } from './sql-highlight.js'
import { insertColumnHintsExtension } from './sql-insert-hints-cm.js'

/** Props for {@link SqlCodeEditor}. */
export interface SqlCodeEditorProps {
  readonly id?: string
  readonly value: string
  readonly onChange?: (value: string) => void
  readonly placeholder?: string
  readonly ariaLabel: string
  readonly disabled?: boolean
  readonly readOnly?: boolean
  readonly minHeight?: number
  readonly maxHeight?: number
  readonly lineWrapping?: boolean
  readonly insertHints?: boolean
  readonly error?: boolean
  readonly className?: string
  readonly onModEnter?: () => void
}

/** Framed CodeMirror 6 MySQL editor sharing the plugin's shiki token palette. */
export function SqlCodeEditor({
  id,
  value,
  onChange,
  placeholder,
  ariaLabel,
  disabled = false,
  readOnly = false,
  minHeight = 140,
  maxHeight = 280,
  lineWrapping = false,
  insertHints = true,
  error = false,
  className,
  onModEnter,
}: SqlCodeEditorProps) {
  const hostRef = useRef<HTMLDivElement>(null)
  const viewRef = useRef<EditorView | null>(null)
  const editableCompRef = useRef<Compartment | null>(null)
  const placeholderCompRef = useRef<Compartment | null>(null)
  const wrapCompRef = useRef<Compartment | null>(null)
  const syncingRef = useRef(false)
  const onChangeRef = useRef(onChange)
  const onModEnterRef = useRef(onModEnter)
  const [mounted, setMounted] = useState(false)

  onChangeRef.current = onChange
  onModEnterRef.current = onModEnter

  const locked = disabled || readOnly

  useEffect(() => {
    setMounted(true)
  }, [])

  useEffect(() => {
    if (!mounted || hostRef.current === null) return
    const editableComp = new Compartment()
    const placeholderComp = new Compartment()
    const wrapComp = new Compartment()
    editableCompRef.current = editableComp
    placeholderCompRef.current = placeholderComp
    wrapCompRef.current = wrapComp

    const theme = EditorView.theme({
      ...SQL_BASE_THEME_SPEC,
      '.cm-scroller': {
        fontFamily: 'inherit',
        lineHeight: '1.6',
        minHeight: String(minHeight) + 'px',
        maxHeight: String(maxHeight) + 'px',
        overflow: 'auto',
      },
      '.cm-content': {
        padding: '10px 0',
        caretColor: 'var(--dsb-dms-accent, #0f766e)',
      },
      '.cm-line': {
        padding: '0 16px 0 8px',
      },
      '.cm-gutters': {
        backgroundColor: 'var(--dsb-surface-subtle, rgba(128,132,142,.05))',
        borderRight: '1px solid var(--dsb-divider, rgba(128,132,142,.16))',
        color: 'var(--dsb-dim, #717684)',
        minWidth: '34px',
        padding: '0 2px',
      },
      '.cm-lineNumbers .cm-gutterElement': {
        padding: '0 6px 0 4px',
        minWidth: '24px',
        fontVariantNumeric: 'tabular-nums',
      },
      '.cm-placeholder': {
        color: 'var(--dsb-dim, #868e96)',
        fontFamily: 'var(--dsw-font-family, system-ui, sans-serif)',
        fontStyle: 'normal',
      },
      '.cm-cursor': {
        borderLeftColor: 'var(--dsb-dms-accent, #0f766e)',
        borderLeftWidth: '2px',
      },
    })

    const extensions = [
      lineNumbers(),
      highlightActiveLine(),
      highlightActiveLineGutter(),
      history(),
      drawSelection(),
      indentOnInput(),
      bracketMatching(),
      closeBrackets(),
      MySQL.language,
      syntaxHighlighting(SQL_HIGHLIGHT),
      ...(insertHints ? [insertColumnHintsExtension()] : []),
      theme,
      EditorState.tabSize.of(2),
      wrapComp.of(lineWrapping ? EditorView.lineWrapping : []),
      editableComp.of([
        EditorState.readOnly.of(locked),
        EditorView.editable.of(!locked),
      ]),
      placeholderComp.of(placeholder !== undefined && placeholder.length > 0 ? placeholderExt(placeholder) : []),
      Prec.highest(keymap.of([
        {
          key: 'Mod-Enter',
          run: () => {
            if (onModEnterRef.current === undefined) return false
            onModEnterRef.current()
            return true
          },
        },
      ])),
      keymap.of([
        ...closeBracketsKeymap,
        ...historyKeymap,
        indentWithTab,
        ...defaultKeymap,
      ]),
      EditorView.updateListener.of(update => {
        if (syncingRef.current || !update.docChanged) return
        onChangeRef.current?.(update.state.doc.toString())
      }),
    ]

    const view = new EditorView({
      parent: hostRef.current,
      state: EditorState.create({ doc: value, extensions }),
    })
    view.contentDOM.setAttribute('aria-label', ariaLabel)
    if (id !== undefined) view.contentDOM.setAttribute('id', id)
    const detachMouseScroll = attachMouseHorizontalScroll(view.scrollDOM)
    viewRef.current = view

    return () => {
      detachMouseScroll()
      view.destroy()
      viewRef.current = null
      editableCompRef.current = null
      placeholderCompRef.current = null
      wrapCompRef.current = null
    }
  }, [mounted, minHeight, maxHeight, insertHints])

  useEffect(() => {
    const view = viewRef.current
    const comp = wrapCompRef.current
    if (view === null || comp === null) return
    view.dispatch({
      effects: comp.reconfigure(lineWrapping ? EditorView.lineWrapping : []),
    })
  }, [lineWrapping])

  useEffect(() => {
    const view = viewRef.current
    if (view === null) return
    if (view.state.doc.toString() === value) return
    syncingRef.current = true
    view.dispatch({
      changes: { from: 0, to: view.state.doc.length, insert: value },
    })
    syncingRef.current = false
  }, [value])

  useEffect(() => {
    const view = viewRef.current
    const comp = editableCompRef.current
    if (view === null || comp === null) return
    view.dispatch({
      effects: comp.reconfigure([
        EditorState.readOnly.of(locked),
        EditorView.editable.of(!locked),
      ]),
    })
  }, [locked])

  useEffect(() => {
    const view = viewRef.current
    const comp = placeholderCompRef.current
    if (view === null || comp === null) return
    view.dispatch({
      effects: comp.reconfigure(placeholder !== undefined && placeholder.length > 0 ? placeholderExt(placeholder) : []),
    })
  }, [placeholder])

  useEffect(() => {
    const view = viewRef.current
    if (view === null) return
    view.contentDOM.setAttribute('aria-label', ariaLabel)
    if (id !== undefined) view.contentDOM.setAttribute('id', id)
    else view.contentDOM.removeAttribute('id')
  }, [ariaLabel, id])

  return (
    <div
      className={cn('dsb-ui-code-editor', className)}
      data-code-editor="sql"
      data-error={error ? 'true' : undefined}
      data-disabled={disabled ? 'true' : undefined}
      data-readonly={readOnly ? 'true' : undefined}
      data-wrap={lineWrapping ? 'true' : undefined}
    >
      {mounted ? (
        <div ref={hostRef} className="dsb-ui-code-editor-host" />
      ) : value.length > 0 ? (
        <div
          className="dsb-ui-code-editor-fallback"
          style={{ minHeight: String(minHeight) + 'px', maxHeight: String(maxHeight) + 'px' }}
          aria-label={ariaLabel}
        >
          <SqlPreview sql={value} insertHints={insertHints} />
        </div>
      ) : (
        <div
          className="dsb-ui-code-editor-fallback dsb-ui-code-editor-placeholder"
          style={{ minHeight: String(minHeight) + 'px', maxHeight: String(maxHeight) + 'px' }}
          aria-label={ariaLabel}
        >
          {placeholder ?? ''}
        </div>
      )}
    </div>
  )
}
