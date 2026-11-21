import { MySQL } from '@codemirror/lang-sql'
import { classHighlighter, highlightTree } from '@lezer/highlight'
import type { ReactNode } from 'react'

/** Render server SQL with syntax colors while preserving the original selectable text. */
export function SqlPreview({ sql }: { readonly sql: string }) {
  const fragments: ReactNode[] = []
  let offset = 0
  highlightTree(MySQL.language.parser.parse(sql), classHighlighter, (from, to, classes) => {
    if (from > offset) fragments.push(sql.slice(offset, from))
    fragments.push(<span key={from} className={classes}>{sql.slice(from, to)}</span>)
    offset = to
  })
  if (offset < sql.length) fragments.push(sql.slice(offset))
  return <pre className="dsb-pre dsb-sql-preview" tabIndex={0}>{fragments}</pre>
}
