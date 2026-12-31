/**
 * CodeMirror 6 inline column-hint widget extension for `INSERT` / `REPLACE`
 * `VALUES (...)` clauses.
 *
 * Renders empty `<span class="dsb-insert-hint" data-hint="...">` widgets
 * whose text comes from CSS `::before { content: attr(data-hint); }`, keeping
 * selection and clipboard copy pure SQL.
 *
 * @module dsh-sqlboy/client/ui/sql-insert-hints-cm
 */

import { RangeSetBuilder, type Extension } from '@codemirror/state'
import {
  Decoration,
  type DecorationSet,
  type EditorView,
  ViewPlugin,
  type ViewUpdate,
  WidgetType,
} from '@codemirror/view'
import {
  extractInsertColumnHints,
  type InsertColumnHint,
} from '../../domain/sql-insert-hints.js'

/** Options for {@link insertColumnHintsExtension}. */
export interface InsertColumnHintsExtensionOptions {
  /** Synchronous column lookup for column-less `INSERT INTO tbl VALUES (...)`. */
  readonly resolveColumns?: (table: string) => readonly string[] | null | undefined
}

class InsertHintWidget extends WidgetType {
  constructor(
    readonly label: string,
    readonly overflow: boolean,
  ) {
    super()
  }

  override eq(other: InsertHintWidget): boolean {
    return other.label === this.label && other.overflow === this.overflow
  }

  override toDOM(): HTMLElement {
    const span = document.createElement('span')
    span.className = 'dsb-insert-hint'
    span.dataset.hint = this.label
    if (this.overflow) span.dataset.overflow = 'true'
    span.setAttribute('aria-hidden', 'true')
    return span
  }

  override ignoreEvent(): boolean {
    return false
  }
}

function buildDecorations(view: EditorView, hints: readonly InsertColumnHint[]): DecorationSet {
  const builder = new RangeSetBuilder<Decoration>()
  const visible = view.visibleRanges
  if (visible.length === 0 || hints.length === 0) return builder.finish()

  let rangeIdx = 0
  for (const hint of hints) {
    while (rangeIdx < visible.length && visible[rangeIdx]!.to < hint.pos) {
      rangeIdx += 1
    }
    const range = visible[rangeIdx]
    if (range === undefined) break
    if (hint.pos < range.from) continue
    builder.add(
      hint.pos,
      hint.pos,
      Decoration.widget({
        widget: new InsertHintWidget(hint.label, hint.overflow),
        side: -1,
      }),
    )
  }
  return builder.finish()
}

/**
 * Create a CodeMirror 6 extension displaying DBX-style inline column badges
 * before each value expression in `INSERT` / `REPLACE ... VALUES (...)`.
 *
 * @param options - optional synchronous column resolver.
 * @returns a CodeMirror extension.
 */
export function insertColumnHintsExtension(options?: InsertColumnHintsExtensionOptions): Extension {
  return ViewPlugin.fromClass(
    class {
      hints: readonly InsertColumnHint[]
      decorations: DecorationSet

      constructor(view: EditorView) {
        this.hints = extractInsertColumnHints(view.state.doc.toString(), options)
        this.decorations = buildDecorations(view, this.hints)
      }

      update(update: ViewUpdate): void {
        if (update.docChanged) {
          this.hints = extractInsertColumnHints(update.state.doc.toString(), options)
          this.decorations = buildDecorations(update.view, this.hints)
        } else if (update.viewportChanged) {
          this.decorations = buildDecorations(update.view, this.hints)
        }
      }
    },
    { decorations: plugin => plugin.decorations },
  )
}
