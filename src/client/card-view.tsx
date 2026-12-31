import { useState, type RefCallback } from 'react'
import { createPortal } from 'react-dom'
import type { DmsOrderSummary, DmsOrderUser } from '../domain/dms-order.js'
import { isDmsConnectionId, isProdEnvType } from '../domain/dms-target.js'
import type { ConnectionTarget } from '../domain/result-set.js'
import { isSlsConnectionId, SLS_TIME_RANGE_PRESETS } from '../domain/sls-query.js'
import type { CopyKey } from './i18n.js'
import type { GridCopy } from './grid.js'
import { OrderDialog, orderStatusMeta } from './order-dialog.js'
import { SearchablePicker, type PickerExtraGroup } from './searchable-picker.js'

const TIME_RANGE_LABELS: Record<(typeof SLS_TIME_RANGE_PRESETS)[number], CopyKey> = {
  last_15m: 'timeLast15m',
  last_1h: 'timeLast1h',
  last_6h: 'timeLast6h',
  last_24h: 'timeLast24h',
  last_3d: 'timeLast3d',
  last_7d: 'timeLast7d',
  today: 'timeToday',
  yesterday: 'timeYesterday',
}

function isPresetTimeRange(value: string): value is (typeof SLS_TIME_RANGE_PRESETS)[number] {
  return (SLS_TIME_RANGE_PRESETS as readonly string[]).includes(value)
}

const ENGINE_LABELS: Record<string, string> = {
  mysql: 'MySQL',
  adb_mysql: 'ADB',
  mariadb: 'MariaDB',
  postgres: 'PostgreSQL',
  postgresql: 'PostgreSQL',
  pg: 'PostgreSQL',
  starrocks: 'StarRocks',
  doris: 'Doris',
  clickhouse: 'ClickHouse',
  sqlite: 'SQLite',
  sqlite3: 'SQLite',
  tidb: 'TiDB',
  mssql: 'SQL Server',
  sqlserver: 'SQL Server',
  oracle: 'Oracle',
}

function formatEngineBadge(type: string): string {
  const key = type.trim().toLowerCase()
  return ENGINE_LABELS[key] ?? type.trim()
}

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
  readonly dmsAuthRequired?: boolean | undefined
  readonly dbxStatus?: 'idle' | 'busy' | 'ok' | 'error' | undefined
  readonly isDms?: boolean | undefined
  readonly isSls?: boolean | undefined
  readonly timeRange?: string | undefined
  readonly canCreateOrder?: boolean | undefined
  readonly activeOrder?: DmsOrderSummary | null | undefined
  readonly orderOpen?: boolean | undefined
  readonly orderSeedSql?: string | undefined
  readonly orderRefreshing?: boolean | undefined
  readonly maxStatements?: number | undefined
  readonly lastOrderClassify?: string | null | undefined
  readonly recentOrderUsers?: readonly DmsOrderUser[] | undefined
  onShortcut(event: KeyboardEvent): void
  onRun(): void
  onMode(open: boolean): void
  onRevert(): void
  onConnection(id: string): void
  onDatabase(name: string): void
  onTimeRange?(range: string): void
  onRefreshConnections?(): void
  onMaxRows?(limit: number): void
  onOpenInDbx?(): void
  onOpenOrder?(): void
  onCloseOrder?(): void
  onRefreshOrder?(): void
  onOrderChange?(order: DmsOrderSummary): void
  onSaveOrderClassify?(key: string): void
  onRememberOrderUsers?(users: readonly DmsOrderUser[]): void
}

/** The edit surface, run controls, and result mount follow the host’s original fence. */
export function CardView({ copy: d, ...p }: CardViewProps) {
  const [customMode, setCustomMode] = useState(false)
  const isSls = p.isSls === true || isSlsConnectionId(p.connection)
  const isDms = p.isDms === true || isDmsConnectionId(p.connection)
  const selectedTarget = p.targets.find(target => target.id === p.connection)
  const isDmsProd = isDms && isProdEnvType(selectedTarget?.env)
  const currentTimeRange = p.timeRange ?? 'last_1h'
  const showCustomInput = customMode || !isPresetTimeRange(currentTimeRange)
  const run = p.busy ? d.cancel : p.selected ? d.runSelection : d.run
  const rowLimits = p.rowLimitOptions ?? []
  const bannerError = p.connectionError ?? (p.databaseError ? { headline: d.databaseLoadFailed, detail: p.databaseError } : null)
  const extraGroups: readonly PickerExtraGroup[] = p.dmsAuthRequired === true
    ? [{
      id: 'dms',
      label: d.categoryDms,
      tone: 'dms',
      notice: d.authRequired,
      ...(p.onRefreshConnections === undefined ? {} : {
        actionLabel: p.loadingTargets ? d.reconnecting : d.refreshConnections,
        onAction: p.onRefreshConnections,
      }),
    }]
    : []
  const toolbar = (
    <div className="dsb-bar" onKeyDown={event => { p.onShortcut(event.nativeEvent) }}>
      <div className="dsb-run-controls">
        <button type="button" className="dsb-run" data-busy={p.busy} title={p.busy ? d.cancel : d.runHint}
          disabled={!p.busy && (p.selectionBlocked || p.loadingDatabases || p.connection === '' || ((isSls || isDms) && p.database === ''))}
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
          searchLabel={d.searchConnections} noMatches={d.noMatchingConnections}
          allLabel={d.categoryAll} clearSearchLabel={d.clearSearch} extraGroups={extraGroups} value={p.connection}
          items={p.targets.map(target => {
            if (target.source === 'dms' || isDmsConnectionId(target.id)) {
              const detail = target.host === null
                ? target.description ?? undefined
                : target.host + (target.port === null ? '' : ':' + target.port)
              return {
                value: target.id,
                label: target.name,
                group: 'dms',
                groupLabel: d.categoryDms,
                ...(target.type ? { badge: formatEngineBadge(target.type) } : {}),
                ...(isProdEnvType(target.env) ? { envBadge: d.envProd } : {}),
                tone: 'dms' as const,
                ...(detail === undefined || detail === '' ? {} : { detail }),
              }
            }
            if (target.type === 'sls') {
              return {
                value: target.id,
                label: target.name,
                group: 'sls',
                groupLabel: d.categorySls,
                badge: target.host ?? 'SLS',
                tone: 'sls' as const,
                ...(target.description ? { detail: target.description } : {}),
              }
            }
            return {
              value: target.id,
              label: target.name,
              group: 'db',
              groupLabel: d.categoryDatabases,
              ...(target.type ? { badge: formatEngineBadge(target.type) } : {}),
              tone: 'db' as const,
              ...(target.host === null ? {} : { detail: target.host + (target.port === null ? '' : ':' + target.port) }),
            }
          })}
          disabled={p.busy || (p.targets.length === 0 && p.dmsAuthRequired !== true)} onChange={p.onConnection} />
        <SearchablePicker key={p.connection}
          label={isSls ? d.slsLogstore : d.database}
          placeholder={isSls
            ? (p.loadingDatabases ? d.loadingLogstores : d.selectLogstore)
            : isDms
              ? (p.loadingDatabases ? d.loadingDatabases : d.database)
              : (p.loadingDatabases ? d.loadingDatabases : d.defaultDatabase)}
          searchLabel={isSls ? d.searchLogstores : d.searchDatabases}
          noMatches={isSls ? d.noMatchingLogstores : d.noMatchingDatabases}
          clearSearchLabel={d.clearSearch}
          value={p.database}
          items={p.loadingDatabases
            ? []
            : (isSls || isDms)
              ? p.databases.map(name => ({ value: name, label: name }))
              : [{ value: '', label: d.defaultDatabase, showOnlyWithoutSearch: true },
                ...p.databases.map(name => ({ value: name, label: name }))]}
          disabled={p.busy || p.loadingDatabases || p.databases.length === 0} onChange={p.onDatabase} />
        {isSls && p.onTimeRange !== undefined ? <>
          <select className="dsb-select dsb-time-select" aria-label={d.slsTimeRange} title={d.slsTimeRange}
            value={showCustomInput ? 'custom' : currentTimeRange} disabled={p.busy} onChange={event => {
              const choice = event.currentTarget.value
              if (choice === 'custom') {
                setCustomMode(true)
                return
              }
              setCustomMode(false)
              p.onTimeRange?.(choice)
            }}>
            {SLS_TIME_RANGE_PRESETS.map(preset => <option key={preset} value={preset}>{d[TIME_RANGE_LABELS[preset]]}</option>)}
            <option value="custom">{d.timeCustom}</option>
          </select>
          {showCustomInput ? <input type="text" className="dsb-select dsb-time-input"
            aria-label={d.slsTimeRange} placeholder={d.timeCustomPlaceholder}
            value={currentTimeRange} disabled={p.busy}
            onKeyDown={event => { event.stopPropagation() }}
            onChange={event => { p.onTimeRange?.(event.currentTarget.value) }} /> : null}
        </> : null}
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
        {!isSls && !isDms && p.onOpenInDbx !== undefined && p.connection !== '' && !p.refused ? <button type="button" className="dsb-action dsb-dbx-btn"
          disabled={p.busy || p.dbxStatus === 'busy'} title={d.openInDbx} onClick={p.onOpenInDbx}>
          {p.dbxStatus === 'ok' ? d.openedInDbx : d.openInDbx}
        </button> : null}
        {p.canCreateOrder === true && p.onOpenOrder !== undefined ? <button type="button" className="dsb-action dsb-order-btn"
          disabled={p.busy} onClick={p.onOpenOrder}>
          {d.submitChangeOrder}
        </button> : null}
      </div>
      <span className="dsb-chip" data-tone={p.refused || isDmsProd || p.dbxStatus === 'error' ? 'warn' : isDms ? 'dms' : undefined}
        data-env={isDmsProd ? 'prod' : undefined} title={p.chipHint}>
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
    {p.activeOrder !== null && p.activeOrder !== undefined ? (() => {
      const status = orderStatusMeta(d, p.activeOrder)
      return <div className="dsb-order-bar" role="status">
        <span className="dsb-order-bar-id">#{p.activeOrder.orderId}</span>
        <span className="dsb-order-status" data-tone={status.tone}>{status.text}</span>
        <span className="dsb-order-bar-actions">
          {p.onRefreshOrder !== undefined ? <button type="button" className="dsb-action"
            disabled={p.orderRefreshing === true} onClick={p.onRefreshOrder}>
            {d.refreshOrderStatus}
          </button> : null}
          {p.onOpenOrder !== undefined ? <button type="button" className="dsb-action" onClick={p.onOpenOrder}>
            {d.reopenOrder}
          </button> : null}
          <a className="dsb-order-link" href={p.activeOrder.detailUrl} target="_blank" rel="noopener noreferrer">
            {d.openInDms}
          </a>
        </span>
      </div>
    })() : null}
    {p.orderOpen === true && typeof document !== 'undefined' ? (
      <OrderDialog
        copy={d}
        target={selectedTarget}
        connectionId={p.connection}
        database={p.database}
        seedSql={p.orderSeedSql ?? ''}
        maxStatements={p.maxStatements ?? 20}
        initialOrder={p.activeOrder ?? null}
        lastClassify={p.lastOrderClassify ?? null}
        recentUsers={p.recentOrderUsers ?? []}
        onSaveClassify={key => { p.onSaveOrderClassify?.(key) }}
        onRememberUsers={users => { p.onRememberOrderUsers?.(users) }}
        onOrderChange={order => { p.onOrderChange?.(order) }}
        onClose={() => { p.onCloseOrder?.() }}
      />
    ) : null}
    <div ref={p.resultHost} />
  </>
}
