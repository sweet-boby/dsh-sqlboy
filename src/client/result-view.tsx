import { useState } from 'react'
import type { CopyFormat, ExportFormat, GridCopy, ResultView, TableTarget } from './grid.js'
import { TableDetails } from './table-details.js'
import {
  Button,
  ChevronDown,
  Columns3,
  Copy,
  Download,
  DropdownMenu,
  ICON_STROKE,
  Info,
  RotateCcw,
  SegmentedControl,
  Select,
  Spinner,
  Tooltip,
  TooltipProvider,
} from './ui/index.js'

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

  return (
    <TooltipProvider>
      <div className="dsb-head">
        <div className="dsb-result-summary" role="status">
          {p.state === 'busy' ? <Spinner /> : null}
          <strong>{p.title}</strong>
          {p.summary === '' ? null : <span>{p.summary}</span>}
        </div>
        {p.state === 'ok' ? (
          <div className="dsb-result-actions">
            <SegmentedControl
              size="xs"
              ariaLabel={d.resultView}
              value={p.view}
              itemDataAttr="view"
              className="dsb-tabs"
              options={VIEWS.map(([view, key]) => ({ value: view, label: d[key] }))}
              onValueChange={p.onView}
            />
            {p.hasCatalog && p.view === 'table' ? (
              <Tooltip content={d.columnType + ' + ' + d.columnComment}>
                <Button
                  variant="ghost"
                  size="sm"
                  active={p.info}
                  icon={<Info size={13} strokeWidth={ICON_STROKE} aria-hidden="true" />}
                  onClick={p.onInfo}
                >
                  {d.columnInfo}
                </Button>
              </Tooltip>
            ) : null}
            {p.view === 'table' && totalCols > 0 && p.onOpenColumns !== undefined ? (
              <Button
                variant="ghost"
                size="sm"
                active={hiddenCols > 0}
                icon={<Columns3 size={13} strokeWidth={ICON_STROKE} aria-hidden="true" />}
                onClick={event => { p.onOpenColumns?.(event.currentTarget) }}
              >
                {columnsLabel}
              </Button>
            ) : null}
            {p.tableTarget && p.tableTarget.tables.length > 0 ? <TableDetails copy={d} target={p.tableTarget} /> : null}
            {p.canReset ? (
              <Button
                variant="ghost"
                size="sm"
                icon={<RotateCcw size={12.5} strokeWidth={ICON_STROKE} aria-hidden="true" />}
                onClick={p.onReset}
              >
                {d.resetView}
              </Button>
            ) : null}
            <div className="dsb-copy-group">
              <Button
                variant="secondary"
                size="sm"
                icon={<Copy size={12.5} strokeWidth={ICON_STROKE} aria-hidden="true" />}
                onClick={() => { p.onCopy(format) }}
              >
                {d.copy}
              </Button>
              <Select
                size="sm"
                ariaLabel={d.copyFormat}
                value={format}
                className="dsb-copy-format-select"
                options={FORMATS.map(([id, key]) => ({ value: id, label: d[key] }))}
                onValueChange={next => {
                  const choice = FORMATS.find(([id]) => id === next)
                  if (choice !== undefined) setFormat(choice[0])
                }}
              />
            </div>
            {p.onExport !== undefined ? (
              <DropdownMenu
                ariaLabel={d.exportLabel}
                align="end"
                trigger={(
                  <Button
                    variant="secondary"
                    size="sm"
                    className="dsb-export-trigger"
                    aria-label={d.exportLabel}
                    icon={<Download size={12.5} strokeWidth={ICON_STROKE} aria-hidden="true" />}
                    trailingIcon={<ChevronDown size={12} strokeWidth={ICON_STROKE} aria-hidden="true" />}
                  >
                    {d.exportLabel}
                  </Button>
                )}
                items={EXPORTS.map(([id, key]) => ({
                  id,
                  label: d[key],
                  onSelect: () => { p.onExport?.(id) },
                }))}
              />
            ) : null}
          </div>
        ) : null}
        <span className="dsb-copy-feedback" role="status" data-tone={p.copyState === 'failed' ? 'error' : undefined}>{feedback}</span>
      </div>
    </TooltipProvider>
  )
}
