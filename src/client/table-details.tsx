import { useEffect, useId, useRef, useState } from 'react'
import { isDmsConnectionId } from '../domain/dms-target.js'
import { openTableInDbx, readTableDetails, type TableDetailsResponse } from './api.js'
import type { GridCopy, TableTarget } from './grid.js'
import { SqlPreview } from './sql-preview.js'

interface Props {
  readonly copy: GridCopy['dictionary']
  readonly target: TableTarget
}

/** Inspect a table from the successful run without changing its result view. */
export function TableDetails({ copy: d, target }: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const title = useId()
  const [open, setOpen] = useState(false)
  const [table, setTable] = useState(target.tables[0] ?? '')
  const [view, setView] = useState<'columns' | 'ddl'>('columns')
  const [payload, setPayload] = useState<TableDetailsResponse | null>(null)
  const [handoffStatus, setHandoffStatus] = useState<'idle' | 'busy' | 'ok' | 'error'>('idle')
  useEffect(() => {
    if (!open) return
    setHandoffStatus('idle')
    const request = new AbortController()
    void readTableDetails({ connectionId: target.connectionId, database: target.database, table }, request.signal)
      .then(result => { if (!request.signal.aborted) setPayload(result) })
      .catch(error => {
        if (!request.signal.aborted) setPayload({ ok: false, failure: { code: 'gateway-error', detail: error instanceof Error ? error.message : '' } })
      })
    return () => { request.abort() }
  }, [open, table, target])

  const error = (detail: string) => <p role="status">{d.metadataFailed}{detail ? `: ${detail}` : ''}</p>
  return <>
    <button type="button" className="dsb-action" aria-haspopup="dialog" onClick={() => {
      dialog.current?.showModal()
      setPayload(null)
      setOpen(true)
    }}>{d.tableDetails}</button>
    <dialog ref={dialog} className="dsb-table-dialog" aria-labelledby={title} onClose={() => { setOpen(false) }}>
      <header className="dsb-table-dialog-head">
        <strong id={title}>{d.tableDetails}</strong>
        <button type="button" className="dsb-action" onClick={() => { dialog.current?.close() }}>{d.close}</button>
      </header>
      <div className="dsb-table-dialog-bar">
        {target.tables.length === 1 ? <code>{table}</code> : <select className="dsb-select" aria-label={d.table} value={table} onChange={event => {
          setPayload(null)
          setTable(event.currentTarget.value)
        }}>{target.tables.map(name => <option key={name} value={name}>{name}</option>)}</select>}
        <div className="dsb-tabs" role="group" aria-label={d.tableDetails}>
          <button type="button" aria-pressed={view === 'columns'} onClick={() => { setView('columns') }}>{d.tableStructure}</button>
          <button type="button" aria-pressed={view === 'ddl'} onClick={() => { setView('ddl') }}>{d.tableDdl}</button>
        </div>
        {target.engine !== 'sls' && !isDmsConnectionId(target.connectionId) ? <>
          <button type="button" className="dsb-action" disabled={handoffStatus === 'busy' || table.length === 0} onClick={() => {
            setHandoffStatus('busy')
            void openTableInDbx({ connectionId: target.connectionId, database: target.database, table })
              .then(res => { setHandoffStatus(res.ok ? 'ok' : 'error') })
              .catch(() => { setHandoffStatus('error') })
          }}>{handoffStatus === 'ok' ? d.openedInDbx : d.openTableInDbx}</button>
          {handoffStatus === 'error' ? <span className="dsb-chip" data-tone="warn" role="status">{d.openInDbxFailed}</span> : null}
        </> : null}
      </div>
      <div className="dsb-table-dialog-body">
        {payload === null ? <p role="status">{d.metadataLoading}</p>
          : !payload.ok ? 'reason' in payload ? <p role="status">{d.metadataHostUnavailable}</p> : error(payload.failure.detail)
          : view === 'columns' ? !payload.columns.ok ? error(payload.columns.detail)
            : payload.columns.value.length === 0 ? <p>{d.noTableColumns}</p>
            : <table><thead><tr>{[d.columnName, d.columnType, d.columnNullable, d.columnPrimary, d.columnDefault, d.columnComment]
              .map((label, index) => <th scope="col" key={index}>{label}</th>)}</tr></thead>
            <tbody>{payload.columns.value.map(column => <tr key={column.name}>
              <td><code>{column.name}</code></td><td><code>{column.type}</code></td>
              <td>{column.nullable === null ? '—' : column.nullable ? d.yes : d.no}</td><td>{column.primaryKey ? d.yes : '—'}</td>
              <td>{column.defaultValue ?? '—'}</td><td>{column.comment || '—'}</td>
            </tr>)}</tbody></table>
          : !payload.ddl.ok ? error(payload.ddl.detail)
            : payload.ddl.value === null ? <p>{d.noTableDdl}</p>
            : <>{payload.ddl.value.truncated ? <p role="status">{d.partialTableDdl}</p> : null}
              <SqlPreview sql={payload.ddl.value.text} /></>}
      </div>
    </dialog>
  </>
}
