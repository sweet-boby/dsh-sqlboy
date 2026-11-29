import type { RefCallback } from 'react'
import { createPortal } from 'react-dom'
import type { ConnectionTarget } from '../domain/result-set.js'
import type { GridCopy } from './grid.js'
import { SearchablePicker } from './searchable-picker.js'

/** Connection or database loading failure surfaced inline on the card. */
export interface CardBannerError {
  readonly headline: string
  readonly detail: string
}

/** Render-ready state and actions for one conversation SQL card. */
export interface CardViewProps {
  readonly copy: GridCopy['dictionary']
  readonly editorHost: RefCallback<HTMLDivElement>
  readonly resultHost: RefCallback<HTMLDivElement>
  readonly modeButton: RefCallback<HTMLButtonElement>
  readonly originalToolbar: HTMLElement | null
  readonly open: boolean
  readonly modified: boolean
  readonly catalogHint: boolean
  readonly label: string
  readonly busy: boolean
  readonly loadingTargets: boolean
  readonly loadingDatabases: boolean
  readonly selected: boolean
  readonly selectionBlocked: boolean
  readonly connection: string
  readonly database: string
  readonly targets: readonly ConnectionTarget[]
  readonly databases: readonly string[]
  readonly chip: string
  readonly chipHint: string
  readonly refused: boolean
  readonly maxRows?: number | undefined
  readonly rowLimitOptions?: readonly number[] | undefined
  readonly connectionError?: CardBannerError | null | undefined
  readonly databaseError?: string | null | undefined
  readonly dbxStatus?: 'idle' | 'busy' | 'ok' | 'error' | undefined
  onShortcut(event: KeyboardEvent): void
  onRun(): void
  onMode(open: boolean): void
  onRevert(): void
  onConnection(id: string): void
  onDatabase(name: string): void
  onRefreshConnections?(): void
  onMaxRows?(limit: number): void
  onOpenInDbx?(): void
}

/** The edit surface, run controls, and result mount follow the host’s original fence. */
export function CardView({ copy: d, ...p }: CardViewProps) {
  const run = p.busy ? d.cancel : p.selected ? d.runSelection : d.run
  const rowLimits = p.rowLimitOptions ?? []
  const bannerError = p.connectionError ?? (p.databaseError ? { headline: d.databaseLoadFailed, detail: p.databaseError } : null)
  const toolbar = (
    <div className="dsb-bar" onKeyDown={event => { p.onShortcut(event.nativeEvent) }}>
      <div className="dsb-run-controls">
        <button type="button" className="dsb-run" data-busy={p.busy} title={p.busy ? d.cancel : d.runHint}
          disabled={!p.busy && (p.selectionBlocked || p.loadingDatabases || p.connection === '')}
          onMouseDown={event => { event.preventDefault() }} onClick={p.onRun}>
          <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true" fill="currentColor">
            {p.busy ? <rect x="3" y="3" width="10" height="10" rx="1.5" /> : <path d="M4 2.8a.7.7 0 0 1 1.1-.6l8 5.2a.7.7 0 0 1 0 1.2l-8 5.2a.7.7 0 0 1-1.1-.6z" />}
          </svg>
          {run}
        </button>
        <button type="button" ref={p.modeButton} className="dsb-action dsb-edit" aria-pressed={p.open}
          title={p.open ? d.originalHint : d.editHint} data-modified={p.modified}
          aria-label={p.modified ? (p.open ? d.showOriginal : d.edit) + ' · ' + d.modified : undefined}
          onClick={() => { p.onMode(!p.open) }}>{p.open ? d.showOriginal : d.edit}</button>
      </div>
      <div className="dsb-targets">
        <SearchablePicker label={d.connection} placeholder={p.loadingTargets ? d.loadingTargets : d.noConnections}
          searchLabel={d.searchConnections} noMatches={d.noMatchingConnections} value={p.connection}
          items={p.targets.map(target => ({
            value: target.id, label: target.name,
            ...(target.host === null ? {} : { detail: target.host + (target.port === null ? '' : ':' + target.port) }),
          }))}
          disabled={p.busy || p.targets.length === 0} onChange={p.onConnection} />
        <SearchablePicker key={p.connection} label={d.database} placeholder={p.loadingDatabases ? d.loadingDatabases : d.defaultDatabase}
          searchLabel={d.searchDatabases} noMatches={d.noMatchingDatabases} value={p.database}
          items={p.loadingDatabases ? [] : [{ value: '', label: d.defaultDatabase, showOnlyWithoutSearch: true },
            ...p.databases.map(name => ({ value: name, label: name }))]}
          disabled={p.busy || p.loadingDatabases || p.databases.length === 0} onChange={p.onDatabase} />
        {p.onRefreshConnections !== undefined ? <button type="button" className="dsb-action dsb-refresh-btn"
          disabled={p.busy || p.loadingTargets} title={d.refreshConnections} aria-label={d.refreshConnections}
          data-loading={p.loadingTargets ? 'true' : undefined} onClick={p.onRefreshConnections}>
          <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.6">
            <path d="M13.2 8a5.2 5.2 0 1 1-1.4-3.6M13.2 2.8v2.6h-2.6" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button> : null}
        {p.onMaxRows !== undefined && p.maxRows !== undefined && rowLimits.length > 0 ? <select
          className="dsb-select dsb-limit-select" aria-label={d.rowLimit} title={d.rowLimit}
          value={String(p.maxRows)} disabled={p.busy} onChange={event => {
            const parsed = Number(event.currentTarget.value)
            if (Number.isInteger(parsed) && parsed > 0) p.onMaxRows?.(parsed)
          }}>
          {rowLimits.map(limit => <option key={limit} value={String(limit)}>{String(limit)} {d.rows}</option>)}
        </select> : null}
        {p.onOpenInDbx !== undefined && p.connection !== '' && !p.refused ? <button type="button" className="dsb-action dsb-dbx-btn"
          disabled={p.busy || p.dbxStatus === 'busy'} title={d.openInDbx} onClick={p.onOpenInDbx}>
          {p.dbxStatus === 'ok' ? d.openedInDbx : d.openInDbx}
        </button> : null}
      </div>
      <span className="dsb-chip" data-tone={p.refused || p.dbxStatus === 'error' ? 'warn' : undefined} title={p.chipHint}>
        {p.dbxStatus === 'error' ? d.openInDbxFailed : p.chip}
      </span>
    </div>
  )
  return <>
    <section className="dsb-editor" aria-label={d.editorLabel} hidden={!p.open}>
      <div className="dsb-editor-head">
        <span className="dsb-editor-lang">{p.label}</span>
        {p.open ? toolbar : null}
        {p.modified ? <span className="dsb-editor-badge">{d.modified}</span> : null}
        <span className="dsb-shortcuts">{d.editorHint}</span>
        {p.modified ? <button type="button" className="dsb-action" title={d.revertHint} onClick={p.onRevert}>{d.revert}</button> : null}
      </div>
      <div className="dsb-editor-cm" ref={p.editorHost} />
      {p.catalogHint ? <div className="dsb-editor-catalog-hint" role="status">{d.completionNeedsDatabase}</div> : null}
    </section>
    {!p.open ? p.originalToolbar ? createPortal(toolbar, p.originalToolbar) : toolbar : null}
    {bannerError !== null ? <div className="dsb-conn-error" role="alert">
      <strong>{bannerError.headline}</strong>
      {bannerError.detail ? <span>{bannerError.detail}</span> : null}
      {p.onRefreshConnections !== undefined ? <button type="button" className="dsb-action dsb-retry-btn"
        disabled={p.loadingTargets || p.loadingDatabases} onClick={p.onRefreshConnections}>
        {p.loadingTargets || p.loadingDatabases ? d.reconnecting : d.retry}
      </button> : null}
    </div> : null}
    <div ref={p.resultHost} />
  </>
}
