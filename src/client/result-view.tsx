import { useState } from 'react'
import type { CopyFormat, ExportFormat, GridCopy, ResultView, TableTarget } from './grid.js'

import { TableDetails } from './table-details.js'

const VIEWS = [['table', 'table'], ['json', 'json'], ['text', 'raw']] as const
const FORMATS = [['tsv', 'copyTsv'], ['json', 'copyJson'], ['markdown', 'copyMarkdown'], ['values', 'copyInsert']] as const
const EXPORTS = [['csv', 'exportCsv'], ['json', 'exportJson'], ['insert', 'exportInsert']] as const

interface Props {
  readonly copy: GridCopy['dictionary']
  readonly state: 'idle' | 'busy' | 'ok' | 'error' | 'cancelled'
  readonly title: string
  readonly summary: string
  readonly view: ResultView
  readonly info: boolean
  readonly hasCatalog: boolean
  readonly canReset: boolean
  readonly tableTarget?: TableTarget | undefined
  readonly copyState: 'idle' | 'copied' | 'failed'
  readonly totalColumns?: number | undefined
  readonly hiddenColumns?: number | undefined
  onView(view: ResultView): void
  onInfo(): void
  onReset(): void
  onCopy(format: CopyFormat): void
  onOpenColumns?(anchor: HTMLElement): void
  onExport?(format: ExportFormat): void
}

/** Result status and actions. The grid owns the rows and their projection. */
export function ResultToolbar({ copy: d, ...p }: Props) {
  const [format, setFormat] = useState<CopyFormat>('tsv')
  const feedback = p.copyState === 'copied' ? d.copied : p.copyState === 'failed' ? d.copyFailed : ''
  const totalCols = p.totalColumns ?? 0
  const hiddenCols = p.hiddenColumns ?? 0
  const columnsLabel = hiddenCols > 0 && totalCols > 0
    ? `${d.columnsPicker} ${String(totalCols - hiddenCols)}/${String(totalCols)}`
    : d.columnsPicker

  return <div className="dsb-head">
    <div className="dsb-result-summary" role="status">
      {p.state === 'busy' ? <span className="dsb-spinner" aria-hidden="true" /> : null}
      <strong>{p.title}</strong>
      {p.summary === '' ? null : <span>{p.summary}</span>}
    </div>
    {p.state === 'ok' ? <div className="dsb-result-actions">
      <div className="dsb-tabs" role="group" aria-label={d.resultView}>
        {VIEWS.map(([view, key]) => <button type="button" key={view} data-view={view} aria-pressed={view === p.view}
          onClick={() => { p.onView(view) }}>{d[key]}</button>)}
      </div>
      {p.hasCatalog && p.view === 'table' ? <button type="button" className="dsb-action" aria-pressed={p.info}
        title={d.columnType + ' + ' + d.columnComment} onClick={p.onInfo}>{d.columnInfo}</button> : null}
      {p.view === 'table' && totalCols > 0 && p.onOpenColumns !== undefined ? <button type="button" className="dsb-action"
        aria-pressed={hiddenCols > 0} onClick={event => { p.onOpenColumns?.(event.currentTarget) }}>{columnsLabel}</button> : null}
      {p.tableTarget && p.tableTarget.tables.length > 0 ? <TableDetails copy={d} target={p.tableTarget} /> : null}
      {p.canReset ? <button type="button" className="dsb-action" onClick={p.onReset}>{d.resetView}</button> : null}
      <div className="dsb-copy-group">
        <button type="button" className="dsb-action" onClick={() => { p.onCopy(format) }}>{d.copy}</button>
        <select className="dsb-select" aria-label={d.copyFormat} value={format} onChange={event => {
          const choice = FORMATS.find(([id]) => id === event.currentTarget.value)
          if (choice !== undefined) setFormat(choice[0])
        }}>
          {FORMATS.map(([id, key]) => <option key={id} value={id}>{d[key]}</option>)}
        </select>
      </div>
      {p.onExport !== undefined ? <select className="dsb-select dsb-export-select" aria-label={d.exportLabel} value="" onChange={event => {
        const choice = EXPORTS.find(([id]) => id === event.currentTarget.value)
        event.currentTarget.value = ''
        if (choice !== undefined) p.onExport?.(choice[0])
      }}>
        <option value="" disabled>{d.exportLabel}</option>
        {EXPORTS.map(([id, key]) => <option key={id} value={id}>{d[key]}</option>)}
      </select> : null}
    </div> : null}
    <span className="dsb-copy-feedback" role="status" data-tone={p.copyState === 'failed' ? 'error' : undefined}>{feedback}</span>
  </div>
}
