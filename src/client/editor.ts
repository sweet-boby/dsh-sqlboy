/**
 * The editor a card shows in place of a code block.
 *
 * The Host's block is only hidden, never rewritten: this element is a sibling
 * that takes the same width and font, so switching modes changes what the reader
 * types into and nothing else.
 *
 * The surface is CodeMirror 6 — the editor DBX's query console uses — with its
 * SQL grammar. Token colors come from the Host's own `--shiki-token-*`
 * variables, so a keyword is the same color in the editor as in the reply's
 * highlighted block, in either theme. Completion merges the dialect's keywords
 * with tables and columns from the catalog, aliases resolved per statement.
 *
 * @module dsh-sqlboy/client/editor
 */

import {
  acceptCompletion, autocompletion, closeBrackets, closeBracketsKeymap, closeCompletion, completionKeymap, startCompletion,
} from '@codemirror/autocomplete'
import type { Completion, CompletionContext, CompletionResult } from '@codemirror/autocomplete'
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands'
import {
  bracketMatching, HighlightStyle, indentOnInput, syntaxHighlighting, syntaxTree,
} from '@codemirror/language'
import { keywordCompletionSource, MySQL } from '@codemirror/lang-sql'
import { EditorState, Prec } from '@codemirror/state'
import type { Extension } from '@codemirror/state'
import {
  drawSelection, EditorView, gutter, GutterMarker, highlightActiveLine, highlightActiveLineGutter, keymap, lineNumbers,
} from '@codemirror/view'
import { tags } from '@lezer/highlight'
import type { ColumnMeta } from '../domain/column-meta.js'
import { isSlsConnectionId, looksLikeSlsQuery } from '../domain/sls-query.js'
import {
  bareTable, resolveQualifier, statementAt, tableBindings,
} from '../domain/sql-completion.js'
import { statementRanges } from '../domain/statement-ranges.js'
import { statementButton } from './statement-buttons.js'
import type { CatalogTarget, SchemaCatalog } from './catalog.js'
import type { CopyKey } from './i18n.js'

/** Copy table the widget reads its labels from. */
type Dictionary = Record<CopyKey, string>

/** What the card does when the reader types or leaves the editor. */
export interface EditorCallbacks {
  /** Text, caret, or selection changed. */
  readonly onInput: () => void
  /** The reader asked to go back to the original block. */
  readonly onExit: () => void
  /** The reader pressed the run shortcut inside the editor. */
  readonly onRun: () => void
  readonly onRunStatement: (sql: string) => void
  readonly canRunStatement: () => boolean
}

/** Where the editor reads catalog facts from. */
export interface EditorCatalog {
  /** Shared catalog cache. */
  readonly catalog: SchemaCatalog
  /**
   * The card's current connection and database.
   * @returns the target the completion list reads.
   */
  readonly target: () => CatalogTarget
}

/** Syntax nodes the completion list stays out of. */
const QUIET_NODES = new Set(['String', 'LineComment', 'BlockComment', 'QuotedIdentifier'])

/** The dialect's keywords, upper-cased, as one completion source. */
const KEYWORDS = keywordCompletionSource(MySQL, true)

/** Common SLS analytics SQL functions and SPL commands offered alongside logstore fields. */
const SLS_COMPLETIONS: readonly Completion[] = [
  'date_trunc', 'from_unixtime', 'to_unixtime', 'json_extract_scalar', 'json_parse',
  'regexp_extract', 'regexp_like', 'approx_distinct', 'histogram', 'arbitrary',
  'parse-json', 'parse-regexp', 'project', 'extend', 'stats', 'where', 'limit',
].map(label => ({ label, type: label.includes('-') ? 'keyword' : 'function', boost: 5 }))

/** Words after which only a table name makes sense. */
const TABLE_POSITION = /\b(?:from|join|update|into|table|describe|desc|truncate)\s+[\w$`]*$/iu

/** Token colors: the Host's shiki variables, so editor and reply agree. */
const HIGHLIGHT = HighlightStyle.define([
  { tag: [tags.keyword, tags.operatorKeyword, tags.modifier], color: 'var(--shiki-token-keyword, #d6336c)' },
  { tag: [tags.string, tags.special(tags.string)], color: 'var(--shiki-token-string, #2f9e44)' },
  { tag: [tags.number, tags.bool, tags.null], color: 'var(--shiki-token-constant, #1c7ed6)' },
  { tag: [tags.comment, tags.lineComment, tags.blockComment], color: 'var(--shiki-token-comment, #868e96)', fontStyle: 'italic' },
  { tag: [tags.typeName, tags.standard(tags.name)], color: 'var(--shiki-token-function, #6741d9)' },
  { tag: [tags.operator, tags.punctuation, tags.paren, tags.bracket], color: 'var(--shiki-token-punctuation, #495057)' },
  { tag: [tags.special(tags.name), tags.labelName], color: 'var(--shiki-token-parameter, #e8590c)' },
])

/** Editor chrome on Host tokens; colors fall back to neutral literals outside DSH. */
const THEME = EditorView.theme({
  '&': {
    backgroundColor: 'transparent',
    color: 'var(--shiki-foreground, var(--dsw-alias-label-primary, #1b1b1f))',
    font: 'var(--dsw-font-markdown-code-block, 12px/1.6 ui-monospace, SFMono-Regular, Menlo, monospace)',
  },
  '&.cm-focused': { outline: 'none' },
  '.cm-scroller': {
    fontFamily: 'inherit',
    lineHeight: 'inherit',
    maxHeight: '60vh',
    minHeight: '64px',
    overflow: 'auto',
  },
  '.cm-content': { padding: '8px 0 14px', caretColor: 'var(--dsw-alias-brand-primary, #4d6bfe)' },
  '.cm-line': { padding: '0 22px 0 6px' },
  '.cm-gutters': {
    backgroundColor: 'transparent',
    border: 'none',
    color: 'var(--dsw-alias-label-tertiary, #80848e)',
    paddingLeft: '8px',
  },
  '.cm-lineNumbers .cm-gutterElement': { padding: '0 6px 0 4px', minWidth: '20px' },
  '.cm-activeLine': { backgroundColor: 'rgba(128,132,142,.07)' },
  '.cm-activeLineGutter': { backgroundColor: 'transparent', color: 'var(--dsw-alias-label-secondary, #4a4d57)' },
  '.cm-cursor': { borderLeftColor: 'var(--dsw-alias-brand-primary, #4d6bfe)', borderLeftWidth: '2px' },
  '&.cm-focused .cm-selectionBackground, .cm-selectionBackground, ::selection': {
    backgroundColor: 'rgba(77,107,254,.18) !important',
  },
  '.cm-matchingBracket': { backgroundColor: 'rgba(77,107,254,.16)', outline: 'none' },
  '.cm-tooltip': {
    border: '1px solid var(--dsw-alias-border-l2, rgba(128,132,142,.28))',
    borderRadius: '8px',
    backgroundColor: 'var(--dsw-alias-bg-overlay, var(--dsw-alias-bg-base, #fff))',
    boxShadow: '0 8px 24px rgba(15,18,30,.14)',
    overflow: 'hidden',
  },
  '.cm-tooltip.cm-tooltip-autocomplete > ul': {
    fontFamily: 'var(--ds-font-family-code, ui-monospace, SFMono-Regular, Menlo, monospace)',
    fontSize: '12px',
    maxHeight: '260px',
    minWidth: '260px',
    maxWidth: '520px',
  },
  '.cm-tooltip.cm-tooltip-autocomplete > ul > li': {
    padding: '3px 10px 3px 6px',
    lineHeight: '20px',
    color: 'var(--dsw-alias-label-primary, #1b1b1f)',
  },
  '.cm-tooltip.cm-tooltip-autocomplete > ul > li[aria-selected]': {
    backgroundColor: 'rgba(77,107,254,.14)',
    color: 'var(--dsw-alias-label-primary, #1b1b1f)',
  },
  '.cm-completionLabel': { fontWeight: '500' },
  '.cm-completionMatchedText': { textDecoration: 'none', color: 'var(--dsw-alias-brand-primary, #4d6bfe)', fontWeight: '700' },
  '.cm-completionDetail': {
    marginLeft: '12px',
    fontStyle: 'normal',
    color: 'var(--dsw-alias-label-tertiary, #80848e)',
    fontFamily: 'var(--dsw-font-family, system-ui)',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
  },
  '.cm-completionIcon': { width: '16px', opacity: '.75', paddingRight: '4px' },
  '.cm-completionInfo': {
    padding: '6px 10px',
    fontFamily: 'var(--dsw-font-family, system-ui)',
    fontSize: '12px',
    maxWidth: '320px',
    color: 'var(--dsw-alias-label-secondary, #4a4d57)',
  },
})

/** A single editable surface, owned by one card. */
export class SqlEditor {
  private readonly view: EditorView
  private targetRevision = 0
  private seeding = false

  /**
   * @param host - the React-owned mount point.
   * @param dictionary - the accessible editor label.
   * @param callbacks - card reactions to typing and to the header actions.
   * @param schema - catalog the completion list reads.
   */
  constructor(
    host: HTMLElement,
    private readonly dictionary: Dictionary,
    private readonly callbacks: EditorCallbacks,
    private readonly schema: EditorCatalog,
  ) {
    this.view = new EditorView({
      parent: host,
      state: EditorState.create({ doc: '', extensions: this.extensions() }),
    })
    this.exposeRunGutter()
    this.view.contentDOM.setAttribute('aria-label', dictionary.editorLabel)
  }

  /** The text being edited. */
  get text(): string {
    return this.view.state.doc.toString()
  }

  /**
   * Put text into the editor; the caller decides what the seed is. Seeding is
   * not an edit, so it leaves the undo history empty.
   * @param text - the source to edit.
   */
  set text(text: string) {
    if (text === this.text) return
    this.seeding = true
    this.view.setState(EditorState.create({ doc: text, selection: { anchor: text.length }, extensions: this.extensions() }))
    this.seeding = false
    this.exposeRunGutter()
  }

  /** Nonempty selection offsets in the draft. */
  selection(): { from: number; to: number } | null {
    const { from, to } = this.view.state.selection.main
    return from === to || !this.view.state.sliceDoc(from, to).trim() ? null : { from, to }
  }

  /** Keep CodeMirror's visual line numbers hidden while exposing the run buttons. */
  private exposeRunGutter(): void {
    this.view.dom.querySelector('.cm-gutters-before')?.removeAttribute('aria-hidden')
    this.view.dom.querySelector('.cm-lineNumbers')?.setAttribute('aria-hidden', 'true')
  }

  /** Update the disabled state when a connection or request changes. */
  refreshRunButtons(): void {
    for (const button of this.view.dom.querySelectorAll<HTMLButtonElement>('.dsb-statement-run')) {
      button.disabled = !this.callbacks.canRunStatement()
    }
  }

  private statementGutter(): Extension {
    let previous: EditorState['doc'] | undefined
    let markers = new Map<number, GutterMarker>()
    const { callbacks, dictionary } = this
    return gutter({
      class: 'dsb-editor-runs',
      lineMarkerChange: update => update.docChanged,
      lineMarker: (view, line) => {
        const { doc } = view.state
        if (doc !== previous) {
          previous = doc
          markers = new Map()
          const text = doc.toString()
          const byLine = new Map<number, { sql: string; index: number }[]>()
          const target = this.schema.target()
          const ranges = (isSlsConnectionId(target.connectionId) || looksLikeSlsQuery(text)) && text.trim().length > 0
            ? [{ from: 0, start: 0, to: text.length }]
            : statementRanges(text) ?? []
          ranges.forEach((range, index) => {
            const start = doc.lineAt(range.start).from
            const entry = { sql: text.slice(range.from, range.to), index }
            const entries = byLine.get(start)
            if (entries === undefined) byLine.set(start, [entry])
            else entries.push(entry)
          })
          for (const [start, entries] of byLine) {
            markers.set(start, new class extends GutterMarker {
              toDOM(): HTMLElement {
                const group = view.dom.ownerDocument.createElement('div')
                for (const entry of entries) {
                  const button = statementButton(group.ownerDocument,
                    dictionary.runStatement.replace('{number}', String(entry.index + 1)), () => {
                      if (view.state.doc === doc && callbacks.canRunStatement()) callbacks.onRunStatement(entry.sql)
                    })
                  button.disabled = !callbacks.canRunStatement()
                  group.append(button)
                }
                return group
              }
            }())
          }
        }
        return markers.get(line.from) ?? null
      },
    })
  }

  /** Focus the visible editor and measure its new layout. */
  focus(): void {
    this.view.requestMeasure()
    this.view.focus()
  }

  /** Drop candidates from the previous catalog target. */
  targetChanged(): void {
    this.targetRevision += 1
    closeCompletion(this.view)
  }

  /** Release the CodeMirror view. */
  dispose(): void {
    this.view.destroy()
  }

  /** Every CodeMirror extension; rebuilt for each seeded state. */
  private extensions(): Extension[] {
    return [
      this.statementGutter(),
      lineNumbers(),
      highlightActiveLine(),
      highlightActiveLineGutter(),
      history(),
      drawSelection(),
      indentOnInput(),
      bracketMatching(),
      closeBrackets(),
      // The grammar only: this editor owns the one completion source, so a
      // qualifier never falls back to keywords.
      MySQL.language,
      autocompletion({
        activateOnTyping: true,
        // A visible candidate can be accepted immediately rather than falling through to indentation.
        interactionDelay: 0,
        icons: true,
        maxRenderedOptions: 80,
        override: [(context: CompletionContext) => this.complete(context)],
      }),
      syntaxHighlighting(HIGHLIGHT),
      THEME,
      EditorState.tabSize.of(2),
      Prec.highest(keymap.of([
        { key: 'Mod-Enter', run: () => { this.callbacks.onRun(); return true } },
        { key: 'Alt-/', run: startCompletion },
      ])),
      keymap.of([
        ...closeBracketsKeymap,
        ...completionKeymap,
        ...historyKeymap,
        {
          key: 'Tab',
          run: view => !view.composing && view.state.selection.ranges.every(range => range.empty) && acceptCompletion(view),
        },
        indentWithTab,
        { key: 'Escape', run: () => { this.callbacks.onExit(); return true } },
        ...defaultKeymap,
      ]),
      EditorView.updateListener.of(update => {
        if (this.seeding) return
        if (update.docChanged || update.selectionSet) this.callbacks.onInput()
      }),
    ]
  }

  /** Catalog completions: tables, and columns of the tables this statement uses. */
  private async complete(context: CompletionContext): Promise<CompletionResult | null> {
    const node = syntaxTree(context.state).resolveInner(context.pos, -1)
    if (QUIET_NODES.has(node.name)) return null
    const doc = context.state.doc.toString()
    const statement = statementAt(doc, context.pos)
    const bindings = tableBindings(statement)
    const target = this.schema.target()
    const revision = this.targetRevision
    const outdated = (): boolean => context.aborted || revision !== this.targetRevision

    if (isSlsConnectionId(target.connectionId)) {
      const word = context.matchBefore(/[\w$@:-]+$/u)
      if (word === null && !context.explicit) return null
      const from = word === null ? context.pos : word.from
      const [fields, keywords] = await Promise.all([
        target.database === null ? Promise.resolve([]) : this.schema.catalog.columns(target, target.database),
        KEYWORDS(context),
      ])
      if (outdated()) return null
      const options: Completion[] = keywords === null ? [] : keywords.options.map(option => ({ ...option, boost: -10 }))
      options.push(...SLS_COMPLETIONS)
      for (const field of fields) options.push(columnOption(field, 35))
      if (options.length === 0) return null
      return { from, options, validFor: /^[\w$@:-]*$/u }
    }

    const dotted = context.matchBefore(/[\w$`]+\.[\w$]*$/u)
    if (dotted !== null) {
      const dot = dotted.text.lastIndexOf('.')
      const qualifier = dotted.text.slice(0, dot).replace(/`/gu, '')
      const table = resolveQualifier(qualifier, bindings) ?? qualifier
      if (target.database === null && !table.includes('.')) return null
      const columns = await this.schema.catalog.columns(target, table)
      if (outdated()) return null
      // An unknown qualifier completes nothing rather than offering keywords.
      return {
        from: dotted.from + dot + 1,
        options: columns.map(column => columnOption(column, 10)),
        validFor: /^[\w$]*$/u,
      }
    }

    const word = context.matchBefore(/[\w$]+$/u)
    if (word === null && !context.explicit) return null
    const from = word === null ? context.pos : word.from
    const before = doc.slice(Math.max(0, from - 64), from)
    const tablesOnly = TABLE_POSITION.test(before + (word?.text ?? ''))

    const columnTables = tablesOnly ? [] : [...new Set(bindings.map(binding => binding.table))]
      .filter(table => target.database !== null || table.includes('.')).slice(0, 8)
    if (this.schema.catalog.enabled && target.database === null && bindings.length > 0 &&
        columnTables.length === 0 && !tablesOnly) return null

    const [tables, lists, keywords] = await Promise.all([
      target.database === null ? [] : this.schema.catalog.tables(target),
      Promise.all(columnTables.map(table => this.schema.catalog.columns(target, table))),
      tablesOnly ? null : KEYWORDS(context),
    ])
    if (outdated()) return null
    const options: Completion[] = keywords === null ? [] : keywords.options.map(option => ({ ...option, boost: -10 }))
    for (const table of tables) {
      options.push({ label: table.name, type: 'class', detail: table.comment, boost: tablesOnly ? 20 : -5 })
    }
    const seen = new Set<string>()
    for (const list of lists) {
      for (const column of list) {
        const key = column.name.toLowerCase()
        if (seen.has(key)) continue
        seen.add(key)
        options.push(columnOption(column, 35, bindings.length > 1 ? bareTable(column.table) : ''))
      }
    }
    if (options.length === 0) return null
    return { from, options, validFor: /^[\w$]*$/u }
  }
}

/**
 * One column as a completion entry: name, type, and comment, the way DBX lists it.
 * @param column - catalog facts.
 * @param boost - ranking bias against keywords.
 * @param table - table to name beside the type when several tables are in play.
 * @returns the completion option.
 */
function columnOption(column: ColumnMeta, boost: number, table = ''): Completion {
  const parts = [column.type, column.comment].filter(part => part.length > 0)
  const info = [table.length > 0 ? table + '.' + column.name : column.name, column.type, column.comment]
    .filter(part => part.length > 0)
    .join('\n')
  return {
    label: column.name,
    type: column.primaryKey ? 'constant' : 'property',
    detail: parts.join('  '),
    info,
    boost,
  }
}
