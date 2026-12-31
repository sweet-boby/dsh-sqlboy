import { MySQL } from '@codemirror/lang-sql'
import { classHighlighter, highlightTree } from '@lezer/highlight'
import type { ReactNode } from 'react'
import { extractInsertColumnHints, type InsertColumnHint } from '../domain/sql-insert-hints.js'

type Segment =
  | { readonly kind: 'text'; readonly text: string; readonly classes: string | null; readonly key: string }
  | { readonly kind: 'hint'; readonly hint: InsertColumnHint; readonly key: string }

function buildHighlightedSegments(sql: string, hints: readonly InsertColumnHint[]): Segment[] {
  const segments: Segment[] = []
  let offset = 0
  let hintIdx = 0

  const emitText = (from: number, to: number, classes: string | null): void => {
    let cursor = from
    while (hintIdx < hints.length && hints[hintIdx]!.pos < to) {
      const hint = hints[hintIdx]!
      if (hint.pos > cursor) {
        segments.push({
          kind: 'text',
          text: sql.slice(cursor, hint.pos),
          classes,
          key: `t-${String(cursor)}-${classes ?? ''}`,
        })
        cursor = hint.pos
      }
      if (hint.pos >= from) {
        segments.push({
          kind: 'hint',
          hint,
          key: `h-${String(hint.pos)}-${String(hint.rowIndex)}-${String(hint.index)}`,
        })
      }
      hintIdx += 1
    }
    if (cursor < to) {
      segments.push({
        kind: 'text',
        text: sql.slice(cursor, to),
        classes,
        key: `t-${String(cursor)}-${classes ?? ''}`,
      })
    }
  }

  highlightTree(MySQL.language.parser.parse(sql), classHighlighter, (from, to, classes) => {
    if (from > offset) emitText(offset, from, null)
    emitText(from, to, classes)
    offset = to
  })
  if (offset < sql.length) emitText(offset, sql.length, null)
  return segments
}

/**
 * Render syntax-highlighted SQL with optional empty inline column-hint spans
 * directly into a DOM DocumentFragment so `textContent` remains byte-identical
 * to `sql`.
 *
 * @param doc - owning DOM document.
 * @param sql - raw SQL source string.
 * @param hints - inline column hints sorted by ascending `pos`.
 * @returns populated fragment ready for a `<code>` element.
 */
export function renderHighlightedSqlToDom(
  doc: Document,
  sql: string,
  hints: readonly InsertColumnHint[],
): DocumentFragment {
  const fragment = doc.createDocumentFragment()
  for (const segment of buildHighlightedSegments(sql, hints)) {
    if (segment.kind === 'hint') {
      const badge = doc.createElement('span')
      badge.className = 'dsb-insert-hint'
      badge.dataset.hint = segment.hint.label
      if (segment.hint.overflow) badge.dataset.overflow = 'true'
      badge.setAttribute('aria-hidden', 'true')
      fragment.append(badge)
      continue
    }
    if (segment.classes === null) {
      fragment.append(doc.createTextNode(segment.text))
    } else {
      const span = doc.createElement('span')
      span.className = segment.classes
      span.textContent = segment.text
      fragment.append(span)
    }
  }
  return fragment
}

/** Render server SQL with syntax colors while preserving the original selectable text. */
export function SqlPreview({
  sql,
  insertHints = false,
}: {
  readonly sql: string
  readonly insertHints?: boolean
}) {
  const hints = insertHints ? extractInsertColumnHints(sql) : []
  const fragments: ReactNode[] = buildHighlightedSegments(sql, hints).map(segment => {
    if (segment.kind === 'hint') {
      return (
        <span
          key={segment.key}
          className="dsb-insert-hint"
          data-hint={segment.hint.label}
          data-overflow={segment.hint.overflow ? 'true' : undefined}
          aria-hidden="true"
        />
      )
    }
    if (segment.classes === null) return segment.text
    return <span key={segment.key} className={segment.classes}>{segment.text}</span>
  })
  return <pre className="dsb-pre dsb-sql-preview" tabIndex={0}>{fragments}</pre>
}
