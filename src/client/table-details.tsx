import { useEffect, useState } from 'react'
import { isDmsConnectionId } from '../domain/dms-target.js'
import { openTableInDbx, readTableDetails, type TableDetailsResponse } from './api.js'
import type { GridCopy, TableTarget } from './grid.js'
import { SqlPreview } from './sql-preview.js'
import {
  Badge,
  Button,
  ExternalLink,
  FileCode2,
  ICON_STROKE,
  ModalDialog,
  SegmentedControl,
  Select,
  Spinner,
  Table2,
} from './ui/index.js'

interface Props {
  readonly copy: GridCopy['dictionary']
  readonly target: TableTarget
}

/** Inspect a table from the successful run without changing its result view. */
export function TableDetails({ copy: d, target }: Props) {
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
        if (!request.signal.aborted) {
          setPayload({ ok: false, failure: { code: 'gateway-error', detail: error instanceof Error ? error.message : '' } })
        }
      })
    return () => { request.abort() }
  }, [open, table, target])

  const renderError = (detail: string) => (
    <p className="dsb-table-dialog-msg" role="status">{d.metadataFailed}{detail ? `: ${detail}` : ''}</p>
  )

  return (
    <>
      <Button
        variant="ghost"
        size="sm"
        aria-haspopup="dialog"
        icon={<Table2 size={13} strokeWidth={ICON_STROKE} aria-hidden="true" />}
        onClick={() => {
          setPayload(null)
          setOpen(true)
        }}
      >
        {d.tableDetails}
      </Button>
      <ModalDialog
        open={open}
        onOpenChange={setOpen}
        size="lg"
        title={d.tableDetails}
        titleIcon={<Table2 size={14} strokeWidth={ICON_STROKE} aria-hidden="true" />}
        closeLabel={d.close}
        className="dsb-table-dialog-shell"
        bodyClassName="dsb-table-dialog-body-wrap"
        footer={(
          <div className="dsb-order-foot-actions">
            <Button variant="secondary" size="sm" onClick={() => { setOpen(false) }}>{d.close}</Button>
          </div>
        )}
      >
        <div className="dsb-table-dialog-bar">
          {target.tables.length === 1 ? (
            <code className="dsb-table-dialog-name">{table}</code>
          ) : (
            <Select
              size="sm"
              ariaLabel={d.table}
              value={table}
              className="dsb-table-dialog-select"
              options={target.tables.map(name => ({ value: name, label: name }))}
              onValueChange={next => {
                setPayload(null)
                setTable(next)
              }}
            />
          )}
          <SegmentedControl
            size="sm"
            ariaLabel={d.tableDetails}
            value={view}
            onValueChange={setView}
            options={[
              {
                value: 'columns',
                label: d.tableStructure,
                icon: <Table2 size={12} strokeWidth={ICON_STROKE} aria-hidden="true" />,
              },
              {
                value: 'ddl',
                label: d.tableDdl,
                icon: <FileCode2 size={12} strokeWidth={ICON_STROKE} aria-hidden="true" />,
              },
            ]}
          />
          {target.engine !== 'sls' && !isDmsConnectionId(target.connectionId) ? (
            <div className="dsb-table-dialog-handoff">
              <Button
                variant="secondary"
                size="sm"
                loading={handoffStatus === 'busy'}
                disabled={table.length === 0}
                icon={<ExternalLink size={12} strokeWidth={ICON_STROKE} aria-hidden="true" />}
                onClick={() => {
                  setHandoffStatus('busy')
                  void openTableInDbx({ connectionId: target.connectionId, database: target.database, table })
                    .then(res => { setHandoffStatus(res.ok ? 'ok' : 'error') })
                    .catch(() => { setHandoffStatus('error') })
                }}
              >
                {handoffStatus === 'ok' ? d.openedInDbx : d.openTableInDbx}
              </Button>
              {handoffStatus === 'error' ? <Badge tone="danger" size="xs">{d.openInDbxFailed}</Badge> : null}
            </div>
          ) : null}
        </div>
        <div className="dsb-table-dialog-body">
          {payload === null ? (
            <div className="dsb-table-dialog-loading" role="status">
              <Spinner />
              <span>{d.metadataLoading}</span>
            </div>
          ) : !payload.ok ? (
            'reason' in payload
              ? <p className="dsb-table-dialog-msg" role="status">{d.metadataHostUnavailable}</p>
              : renderError(payload.failure.detail)
          ) : view === 'columns' ? (
            !payload.columns.ok ? renderError(payload.columns.detail)
              : payload.columns.value.length === 0 ? <p className="dsb-table-dialog-msg">{d.noTableColumns}</p>
                : (() => {
                  const hasExtra = payload.columns.value.some(col => (col.extra ?? '').length > 0)
                  const headers = [
                    d.columnName,
                    d.columnType,
                    d.columnNullable,
                    d.columnPrimary,
                    d.columnDefault,
                    ...(hasExtra ? [d.columnExtra] : []),
                    d.columnComment,
                  ]
                  return (
                    <table>
                      <thead>
                        <tr>
                          {headers.map((label, index) => <th scope="col" key={index}>{label}</th>)}
                        </tr>
                      </thead>
                      <tbody>
                        {payload.columns.value.map(column => {
                          const keyBadge = column.primaryKey
                            ? <Badge tone="warn" size="xs">PK</Badge>
                            : column.key === 'UNI'
                              ? <Badge tone="info" size="xs">UNI</Badge>
                              : column.key === 'MUL'
                                ? <Badge tone="neutral" size="xs">MUL</Badge>
                                : '—'
                          return (
                            <tr key={column.name}>
                              <td><code>{column.name}</code></td>
                              <td><code>{column.type}</code></td>
                              <td>{column.nullable === null ? '—' : column.nullable ? d.yes : d.no}</td>
                              <td>{keyBadge}</td>
                              <td>{column.defaultValue ?? '—'}</td>
                              {hasExtra ? <td><code>{column.extra || '—'}</code></td> : null}
                              <td>{column.comment || '—'}</td>
                            </tr>
                          )
                        })}
                      </tbody>
                    </table>
                  )
                })()
          ) : (
            !payload.ddl.ok ? renderError(payload.ddl.detail)
              : payload.ddl.value === null ? <p className="dsb-table-dialog-msg">{d.noTableDdl}</p>
                : (
                  <>
                    {payload.ddl.value.truncated ? <p className="dsb-table-dialog-msg" role="status">{d.partialTableDdl}</p> : null}
                    <SqlPreview sql={payload.ddl.value.text} />
                  </>
                )
          )}
        </div>
      </ModalDialog>
    </>
  )
}
