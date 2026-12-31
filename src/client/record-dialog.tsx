/**
 * Vertical Record View modal dialog built on {@link ModalDialog}, replacing
 * the native browser `<dialog>` element inside `ResultPanel`.
 *
 * @module dsh-sqlboy/client/record-dialog
 */

import { useState, type ReactNode } from 'react'
import { cellJsonSegments, formatCellJson } from './cell-json.js'
import type { ColumnMeta } from '../domain/column-meta.js'
import type { ResultCell } from '../domain/result-set.js'
import { fill, type CopyKey } from './i18n.js'
import {
  Button,
  ChevronLeft,
  ChevronRight,
  Copy,
  DialogShell,
  ICON_STROKE,
  ModalDialog,
  SearchInput,
  Table2,
} from './ui/index.js'

/** One display-ready field row inside {@link RecordDialog}. */
export interface RecordFieldItem {
  readonly columnName: string
  readonly type: string
  readonly comment: string
  readonly primaryKey?: boolean | undefined
  readonly key?: string | undefined
  readonly nullable?: boolean | null | undefined
  readonly defaultValue?: string | null | undefined
  readonly extra?: string | undefined
  readonly isNull: boolean
  readonly rawText: string
  readonly displayText: string
}

/** Props for {@link RecordDialogContent}. */
export interface RecordDialogContentProps {
  readonly copy: Record<CopyKey, string>
  readonly rowIndex: number
  readonly totalRows: number
  readonly fields: readonly RecordFieldItem[]
  readonly onPrev: () => void
  readonly onNext: () => void
  readonly onCopyRow: () => void
  readonly onCopyValue: (value: string) => void
  readonly onClose: () => void
}

function renderJsonValue(source: string): ReactNode {
  const parts: ReactNode[] = []
  let idx = 0
  for (const seg of cellJsonSegments(source)) {
    if (seg.kind === null) parts.push(seg.text)
    else parts.push(<span key={idx} className={'dsb-json-' + seg.kind}>{seg.text}</span>)
    idx += 1
  }
  return parts
}

/** Pure body/controls for vertical record inspection (used by SSR tests and {@link ModalDialog}). */
function useRecordDialogParts(p: RecordDialogContentProps) {
  const d = p.copy
  const [filter, setFilter] = useState('')
  const needle = filter.trim().toLowerCase()
  const visible = needle.length === 0
    ? p.fields
    : p.fields.filter(field => (
      field.columnName.toLowerCase().includes(needle)
      || field.comment.toLowerCase().includes(needle)
      || field.displayText.toLowerCase().includes(needle)
    ))

  const title = `${d.recordView} · ${fill(d.rowOfTotal, {
    current: String(p.rowIndex + 1),
    total: String(p.totalRows),
  })}`

  const headerExtra = (
    <div className="dsb-detail-actions">
      <Button
        variant="secondary"
        size="xs"
        disabled={p.rowIndex <= 0}
        icon={<ChevronLeft size={12.5} strokeWidth={ICON_STROKE} aria-hidden="true" />}
        onClick={p.onPrev}
      >
        {d.prevRow}
      </Button>
      <Button
        variant="secondary"
        size="xs"
        disabled={p.rowIndex >= p.totalRows - 1}
        trailingIcon={<ChevronRight size={12.5} strokeWidth={ICON_STROKE} aria-hidden="true" />}
        onClick={p.onNext}
      >
        {d.nextRow}
      </Button>
      <Button
        variant="secondary"
        size="xs"
        icon={<Copy size={12} strokeWidth={ICON_STROKE} aria-hidden="true" />}
        onClick={p.onCopyRow}
      >
        {d.copyRowJson}
      </Button>
    </div>
  )

  const body = (
    <>
      <div className="dsb-table-dialog-bar">
        <SearchInput
          value={filter}
          onValueChange={setFilter}
          placeholder={d.searchFields}
          aria-label={d.searchFields}
          clearLabel={d.clearSearch}
        />
      </div>
      <div className="dsb-table-dialog-body">
        <table>
          <thead>
            <tr>
              {[d.columnName, d.columnType, d.cellDetail, ''].map((label, index) => (
                <th scope="col" key={index}>{label}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {visible.map(field => {
              const formatted = field.isNull ? null : formatCellJson(field.rawText, field.type)
              const metaNotes: string[] = []
              if (field.nullable === false) metaNotes.push('NOT NULL')
              else if (field.nullable === true) metaNotes.push('NULL')
              if (field.defaultValue !== undefined && field.defaultValue !== null) {
                metaNotes.push('DEFAULT ' + (field.defaultValue === '' ? "''" : field.defaultValue))
              }
              if (field.extra !== undefined && field.extra.length > 0) metaNotes.push(field.extra)
              return (
                <tr key={field.columnName}>
                  <td>
                    <div className="dsb-th-top">
                      <code>{field.columnName}</code>
                      {field.primaryKey ? <span className="dsb-th-key">PK</span>
                        : field.key === 'UNI' ? <span className="dsb-th-key dsb-th-key-uni">UNI</span>
                          : field.key === 'MUL' ? <span className="dsb-th-key">MUL</span>
                            : null}
                    </div>
                    {field.comment ? <div className="dsb-th-comment">{field.comment}</div> : null}
                  </td>
                  <td>
                    <code>{field.type || '—'}</code>
                    {metaNotes.length > 0 ? <div className="dsb-record-meta">{metaNotes.join(' · ')}</div> : null}
                  </td>
                  <td className={field.isNull ? 'dsb-null' : 'dsb-record-val'}>
                    {formatted !== null ? renderJsonValue(formatted) : field.displayText}
                  </td>
                  <td>
                    <Button
                      variant="ghost"
                      size="xs"
                      icon={<Copy size={11.5} strokeWidth={ICON_STROKE} aria-hidden="true" />}
                      onClick={() => { p.onCopyValue(field.isNull ? 'NULL' : field.rawText) }}
                    >
                      {d.copy}
                    </Button>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </>
  )

  const footer = (
    <div className="dsb-order-foot-actions">
      <Button variant="secondary" size="sm" onClick={p.onClose}>{d.close}</Button>
    </div>
  )

  return { title, headerExtra, body, footer }
}

/** Pure non-portaled SSR-safe record inspector view. */
export function RecordDialogContent(p: RecordDialogContentProps) {
  const { title, headerExtra, body, footer } = useRecordDialogParts(p)
  return (
    <DialogShell
      title={title}
      titleIcon={<Table2 size={14} strokeWidth={ICON_STROKE} aria-hidden="true" />}
      headerExtra={headerExtra}
      footer={footer}
      size="lg"
      closeLabel={p.copy.close}
      bodyClassName="dsb-table-dialog-body-wrap"
      className="dsb-record-dialog"
      onClose={p.onClose}
    >
      {body}
    </DialogShell>
  )
}

/** Props for the live portal-mounted {@link RecordDialog}. */
export interface RecordDialogProps extends RecordDialogContentProps {
  readonly open: boolean
}

/** Radix ModalDialog showing one result row vertically with JSON highlighting and field search. */
export function RecordDialog({ open, ...rest }: RecordDialogProps) {
  const { title, headerExtra, body, footer } = useRecordDialogParts(rest)
  return (
    <ModalDialog
      open={open}
      onOpenChange={next => { if (!next) rest.onClose() }}
      title={title}
      titleIcon={<Table2 size={14} strokeWidth={ICON_STROKE} aria-hidden="true" />}
      headerExtra={headerExtra}
      footer={footer}
      size="lg"
      closeLabel={rest.copy.close}
      bodyClassName="dsb-table-dialog-body-wrap"
      className="dsb-record-dialog"
    >
      {body}
    </ModalDialog>
  )
}

/**
 * Helper converting a raw result row + visible column positions into {@link RecordFieldItem} entries.
 * @param columns - full result column names.
 * @param visibleCols - displayed column indices in visual order.
 * @param row - cells aligned with `visibleCols`.
 * @param metaFor - lookup for optional catalog column metadata.
 * @param formatDisplay - formats a non-null cell string (e.g. timestamp conversion).
 * @returns field items ready for {@link RecordDialog}.
 */
export function buildRecordFields(
  columns: readonly string[],
  visibleCols: readonly number[],
  row: readonly ResultCell[],
  metaFor: (columnName: string, origIndex: number) => ColumnMeta | undefined,
  formatDisplay: (origIndex: number, text: string) => string,
): RecordFieldItem[] {
  return visibleCols.map((origIndex, pos) => {
    const columnName = columns[origIndex] ?? 'column_' + String(origIndex + 1)
    const meta = metaFor(columnName, origIndex)
    const cell = row[pos]
    const isNull = cell === undefined || cell.isNull
    return {
      columnName,
      type: meta?.type ?? '',
      comment: meta?.comment ?? '',
      ...(meta?.primaryKey ? { primaryKey: true } : {}),
      ...(meta?.key !== undefined ? { key: meta.key } : {}),
      ...(meta?.nullable !== undefined ? { nullable: meta.nullable } : {}),
      ...(meta?.defaultValue !== undefined ? { defaultValue: meta.defaultValue } : {}),
      ...(meta?.extra !== undefined ? { extra: meta.extra } : {}),
      isNull,
      rawText: isNull ? '' : cell.text,
      displayText: isNull ? 'NULL' : formatDisplay(origIndex, cell.text),
    }
  })
}
