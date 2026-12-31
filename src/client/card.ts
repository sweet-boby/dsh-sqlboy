/**
 * One interactive card under one SQL code block: target pickers, the run
 * action, and the result panel.
 *
 * The card owns only its own DOM and one in-flight request; the conversation
 * itself (the Host's code block) is never rewritten. A mouse selection inside
 * that block narrows the run to one complete statement. Edit mode hides the
 * block behind an editor seeded with its SQL; while it is open the draft is what
 * runs, and switching back shows the reply's original text again with the draft
 * kept for the next edit.
 *
 * @module dsh-sqlboy/client/card
 */

import { createElement } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import type { Root } from 'react-dom/client'
import { CardView } from './card-view.js'
import type { CardBannerError } from './card-view.js'
import type { ColumnMeta } from '../domain/column-meta.js'
import { isDmsChangeSql } from '../domain/dms-order.js'
import type { DmsOrderSummary } from '../domain/dms-order.js'
import { extractDmsDirective, isDmsConnectionId, isProdEnvType } from '../domain/dms-target.js'
import type { ConnectionTarget } from '../domain/result-set.js'
import { isSlsConnectionId, looksLikeSlsQuery, parseSlsQuery } from '../domain/sls-query.js'
import { isDraftModified } from '../domain/sql-draft.js'
import { buildPushdownSql } from '../domain/sql-pushdown.js'
import type { PushdownSpec } from '../domain/sql-pushdown.js'
import { statementForSelection, statementRanges } from '../domain/statement-ranges.js'
import { extractTableRefs } from '../domain/sql-table.js'
import { classifySql } from '../domain/statement.js'
import type { RunnerConfig } from '../wire.js'
import type { ConnectionsPayload } from '../wire.js'
import { describeColumns, executeSql, fetchDmsOrderDetail, listDatabases, openInDbx } from './api.js'
import type { SqlFence } from './detect.js'
import type { SchemaCatalog } from './catalog.js'
import { SqlEditor } from './editor.js'
import { ResultPanel } from './grid.js'
import type { GridCopy } from './grid.js'
import { failureDetail, failureHeadline, failureHint } from './i18n.js'
import { OriginalInsertHints } from './insert-hints-overlay.js'
import { createDatabasePrefs } from './prefs.js'
import { readSourceSelection } from './selection.js'
import { OriginalStatementButtons } from './statement-buttons.js'

/** Everything a card needs from the mount. */
export interface CardDeps {
  /** Copy table and dictionary. */
  readonly copy: GridCopy
  /** Bootstrap facts from the Host half. */
  readonly config: RunnerConfig
  /**
   * Connections, cached per page by the mount.
   * @param force - bypass cache and re-fetch from the Host.
   * @returns the connections payload.
   */
  readonly connections: (force?: boolean) => Promise<ConnectionsPayload>
  /** Force-refresh connections across all cards on the page. */
  readonly refreshConnections?: () => Promise<ConnectionsPayload>
  /** Page-scoped catalog cache the editor completes from. */
  readonly catalog: SchemaCatalog
}

/** Standard selectable row limits offered on the card toolbar. */
const BASE_ROW_LIMITS = [100, 500, 1000] as const

/**
 * localStorage, or undefined when the browser refuses to expose it.
 * @returns the store, or undefined.
 */
function safeStorage(): Storage | undefined {
  try {
    return window.localStorage
  } catch {
    return undefined
  }
}

/** A live card bound to one code block. */
export class SqlCard {
  /** Plugin-owned sibling after the original code block. */
  readonly root: HTMLElement
  private readonly react: Root
  private readonly toolbarMount: HTMLDivElement
  private editor: SqlEditor | null = null
  private editorHost: HTMLDivElement | null = null
  private modeButton: HTMLButtonElement | null = null
  private readonly panel: ResultPanel
  private open = false
  private connection = ''
  private database = ''
  private databases: readonly string[] = []
  private loadingTargets = true
  private loadingDatabases = false
  private connectionError: CardBannerError | null = null
  private databaseError: string | null = null
  private dmsAuthRequired = false
  private activeOrder: DmsOrderSummary | null = null
  private orderDialogOrder: DmsOrderSummary | null = null
  private orderOpen = false
  private orderInitialTab: 'create' | 'mine' = 'create'
  private orderSeedSql = ''
  private orderRefreshing = false
  private wrapSql = false
  private maxRows: number
  private readonly rowLimitOptions: readonly number[]
  private timeRange: string
  private dbxStatus: 'idle' | 'busy' | 'ok' | 'error' = 'idle'
  private dbxTimer: number | null = null
  private baseRun: { readonly sql: string; readonly connectionId: string; readonly database: string | null } | null = null
  private sql: string
  private selection: string | null = null
  private selectionBlocked = false
  private readonly originalButtons: OriginalStatementButtons
  private readonly originalHints: OriginalInsertHints
  private originalRangeCache: { source: string; ranges: ReturnType<typeof statementRanges> } | null = null
  private rangeCache: { source: string; ranges: ReturnType<typeof statementRanges> } | null = null
  /** Edited copy of the block; null until the reader first opens the editor. */
  private draft: string | null = null
  private controller: AbortController | null = null
  private catalog: AbortController | null = null
  private disposed = false
  private databaseLoad = 0
  private targets: readonly ConnectionTarget[] = []
  private readonly databasePrefs = createDatabasePrefs(safeStorage())

  /**
   * @param fence - the code block this card runs.
   * @param deps - copy, configuration, and the shared connection loader.
   */
  constructor(private fence: SqlFence, private readonly deps: CardDeps) {
    this.sql = fence.sql
    const configuredLimit = Math.max(1, Math.min(1000, deps.config.maxRows || 100))
    this.maxRows = configuredLimit
    this.rowLimitOptions = Array.from(new Set([...BASE_ROW_LIMITS, configuredLimit])).sort((a, b) => a - b)
    const parsedSls = parseSlsQuery(fence.sql)
    const directiveRange = parsedSls.from !== null && parsedSls.to !== null
      ? parsedSls.from + '~' + parsedSls.to
      : parsedSls.timeRange
    this.timeRange = directiveRange ?? this.databasePrefs.lastTimeRange() ?? deps.config.sls?.defaultTimeRange ?? 'last_1h'
    this.root = document.createElement('div')
    this.root.className = 'dsb-root dsb-card-body'
    this.root.dataset.dshSqlRunner = 'card'
    this.react = createRoot(this.root)
    this.toolbarMount = document.createElement('div')
    this.toolbarMount.className = 'dsb-root dsb-banner-toolbar'
    this.panel = new ResultPanel(deps.copy, {
      onApply: spec => { void this.runPushdown(spec) },
      onReset: () => {
        if (this.baseRun !== null) void this.run(this.baseRun.sql)
      },
    })
    this.originalButtons = new OriginalStatementButtons(fence.card, deps.copy.dictionary.runStatement, sql => { if (!this.open) void this.run(sql) })
    this.originalHints = new OriginalInsertHints(fence.card)
    this.attachToolbar()
    this.attach()
    this.render()
    void this.fillConnections()
  }

  /** Restore the sibling mount if the host reordered or removed them. */
  attach(): void {
    const { card } = this.fence
    if (card.nextElementSibling !== this.root) card.after(this.root)
    card.addEventListener('keydown', this.onShortcut)
    if (this.attachToolbar()) this.render()
  }

  /** Keep the portal in the current banner if the Host replaces it. */
  private attachToolbar(): boolean {
    const banner = this.fence.card.querySelector('[data-code-block-banner]')
    if (banner === this.toolbarMount.parentElement) return false
    if (banner === null) this.toolbarMount.remove()
    else banner.insertBefore(this.toolbarMount, banner.lastElementChild)
    return true
  }

  /** Match the plugin-owned mount during host reconciliation. */
  ownsMount(node: Element): boolean {
    return node === this.root
  }

  private readonly onShortcut = (event: KeyboardEvent): void => {
    if (event.target instanceof HTMLElement && event.target.matches('.dsb-statement-run')) return
    if (event.defaultPrevented || event.isComposing || event.key !== 'Enter' || !(event.metaKey || event.ctrlKey)) return
    event.preventDefault()
    void this.run()
  }

  private readonly bindEditor = (node: HTMLDivElement | null): void => { this.editorHost = node }
  private readonly bindMode = (node: HTMLButtonElement | null): void => { this.modeButton = node }
  private readonly bindResult = (node: HTMLDivElement | null): void => { node?.append(this.panel.element) }

  /** Publish the current controls without rebuilding the editor or grid. */
  private render(): void {
    const d = this.deps.copy.dictionary
    const target = this.completionTarget()
    const original = this.fence.code.textContent ?? ''
    const ranges = this.originalRanges(original) ?? []
    const isSls = this.isSlsTarget()
    const activeOriginalCode = this.originalHints.update(original, this.open || isSls) ?? this.fence.code
    this.originalButtons.update(activeOriginalCode, original, ranges, !this.canRunStatement())
    this.editor?.refreshRunButtons()
    const modified = isDraftModified(this.draft, this.sql)
    const isDms = this.isDmsTarget()
    const targetInfo = this.targets.find(item => item.id === this.connection)
    const effective = this.effectiveSql()
    const slsInfo = isSls ? parseSlsQuery(effective) : null
    const info = classifySql(effective)
    const dmsReadOnly = this.deps.config.dms?.readOnly !== false
    const canListOrders = isDms && this.deps.config.dms?.changeOrder === true
    const canCreateOrder = canListOrders && this.database !== '' && isDmsChangeSql(effective)
    const refused = !isSls && (isDms ? dmsReadOnly : this.deps.config.readOnly) && info.kind !== 'read'
    const statement = info.statements > 1 ? String(info.statements) + ' ' + d.statements : info.keyword || 'SQL'
    const slsChip = slsInfo === null
      ? ''
      : slsInfo.mode === 'sql' ? d.slsModeSql : slsInfo.mode === 'spl' ? d.slsModeSpl : d.slsModeSearch
    const dmsChip = isProdEnvType(targetInfo?.env) ? d.dmsProdReadOnly : d.dmsReadOnly
    const chip = this.selectionBlocked
      ? d.ambiguousSelection
      : isSls ? slsChip
        : isDms ? (dmsReadOnly ? dmsChip : statement + ' · ' + d.writable)
          : statement + ' · ' + (this.deps.config.readOnly ? d.readOnly : d.writable)
    const shortcutHint = this.selectionBlocked
      ? d.ambiguousSelection
      : !isSls && this.selection === null && info.statements > 1 ? d.multiStatementHint : d.runHint
    this.react.render(createElement(CardView, {
      copy: d,
      editorHost: this.bindEditor,
      resultHost: this.bindResult,
      modeButton: this.bindMode,
      originalToolbar: this.toolbarMount.parentElement === null ? null : this.toolbarMount,
      open: this.open,
      modified,
      catalogHint: !isSls && !isDms && this.open && this.deps.catalog.enabled && !this.loadingDatabases && target.connectionId !== '' && target.database === null,
      label: this.fence.label ?? (isSls ? 'sls' : 'sql'),
      busy: this.controller !== null,
      selectionBlocked: this.selectionBlocked,
      loadingTargets: this.loadingTargets,
      loadingDatabases: this.loadingDatabases,
      selected: this.selection !== null,
      connection: this.connection,
      database: this.database,
      targets: this.targets,
      databases: this.databases,
      chip,
      chipHint: refused ? d.readOnlyBlocked : shortcutHint,
      refused: refused || this.selectionBlocked,
      maxRows: this.maxRows,
      rowLimitOptions: this.rowLimitOptions,
      connectionError: this.connectionError,
      databaseError: this.databaseError,
      dmsAuthRequired: this.dmsAuthRequired,
      dbxStatus: this.dbxStatus,
      isDms,
      isSls,
      timeRange: this.timeRange,
      canCreateOrder,
      canListOrders,
      activeOrder: this.activeOrder,
      orderDialogOrder: this.orderDialogOrder,
      orderOpen: this.orderOpen,
      orderInitialTab: this.orderInitialTab,
      orderSeedSql: this.orderSeedSql,
      orderRefreshing: this.orderRefreshing,
      maxStatements: this.deps.config.maxStatements,
      lastOrderClassify: this.databasePrefs.lastOrderClassify(),
      recentOrderUsers: this.databasePrefs.recentOrderUsers(),
      wrapSql: this.wrapSql,
      onToggleWrapSql: () => {
        this.wrapSql = !this.wrapSql
        this.editor?.setWrap(this.wrapSql)
        this.render()
      },
      onShortcut: this.onShortcut,
      onRun: () => { void this.run() },
      onMode: open => { this.setMode(open) },
      onRevert: () => { this.revertDraft() },
      onConnection: id => {
        this.connection = id
        this.databaseError = null
        this.databasePrefs.setConnection(id)
        void this.refreshDatabases()
      },
      onDatabase: name => {
        this.database = name
        this.databasePrefs.setTarget(this.connection, name || null)
        this.refreshEditorTarget()
        this.render()
      },
      onTimeRange: range => {
        this.timeRange = range
        if (range.trim().length > 0) this.databasePrefs.setTimeRange(range.trim())
        this.render()
      },
      onRefreshConnections: () => { void this.manualRefreshConnections() },
      onMaxRows: limit => {
        this.maxRows = limit
        this.render()
      },
      onOpenInDbx: () => { void this.handoffToDbx() },
      onOpenOrder: () => {
        this.orderSeedSql = this.selection ?? this.effectiveSql()
        this.orderInitialTab = 'create'
        this.orderDialogOrder = null
        this.orderOpen = true
        this.render()
      },
      onReopenOrder: () => {
        this.orderSeedSql = this.selection ?? this.effectiveSql()
        this.orderInitialTab = 'create'
        this.orderDialogOrder = this.activeOrder
        this.orderOpen = true
        this.render()
      },
      onOpenOrderList: () => {
        this.orderSeedSql = this.selection ?? this.effectiveSql()
        this.orderInitialTab = 'mine'
        this.orderDialogOrder = null
        this.orderOpen = true
        this.render()
      },
      onCloseOrder: () => {
        this.orderOpen = false
        this.render()
      },
      onRefreshOrder: () => { void this.refreshActiveOrder() },
      onOrderChange: order => {
        this.activeOrder = order
        this.render()
      },
      onSaveOrderClassify: key => { this.databasePrefs.setOrderClassify(key) },
      onRememberOrderUsers: users => { this.databasePrefs.rememberOrderUsers(users) },
    }))
  }

  /**
   * Take a re-read of the code block: a streamed reply keeps growing, and the
   * card must run what is on screen.
   * @param fence - the freshest read of the block.
   */
  update(fence: SqlFence): void {
    const previousCode = this.fence.code
    this.fence = fence
    if (fence.sql === this.sql) {
      if (fence.code !== previousCode || this.originalRangeCache?.source !== fence.code.textContent) {
        this.syncSelection()
        this.render()
      }
      return
    }
    // An untouched draft follows the reply; an edited one is the reader's work.
    const followsReply = !isDraftModified(this.draft, this.sql)
    this.sql = fence.sql
    if (followsReply && this.draft !== null) {
      this.draft = fence.sql
      if (this.editor !== null) this.editor.text = fence.sql
    }
    this.syncSelection()
    this.render()
  }

  /**
   * Re-read the mouse selection inside this block, called by the mount's one
   * selection watcher.
   */
  refreshSelection(): void {
    if (this.disposed) return
    if (this.syncSelection()) this.render()
  }

  /** Abort the in-flight run, drop the panel, and detach from the DOM. */
  dispose(): void {
    this.disposed = true
    if (this.dbxTimer !== null) window.clearTimeout(this.dbxTimer)
    this.dbxTimer = null
    this.controller?.abort()
    this.controller = null
    this.catalog?.abort()
    this.catalog = null
    this.hideBlock(false)
    this.fence.card.removeEventListener('keydown', this.onShortcut)
    this.originalButtons.dispose()
    this.originalHints.dispose()
    this.editor?.dispose()
    this.react.unmount()
    this.toolbarMount.remove()
    this.panel.dispose()
    this.root.remove()
  }

  private isSlsTarget(id = this.connection): boolean {
    return id.length > 0 ? isSlsConnectionId(id) : this.fence.isSls === true
  }

  private isDmsTarget(id = this.connection): boolean {
    return isDmsConnectionId(id)
  }

  private effectiveSql(): string {
    return this.selection ?? (this.open ? this.draft ?? this.sql : this.sql)
  }

  private originalRanges(source: string): ReturnType<typeof statementRanges> {
    if (this.originalRangeCache?.source !== source) {
      const ranges = (this.fence.isSls === true || looksLikeSlsQuery(source)) && source.trim().length > 0
        ? [{ from: 0, start: 0, to: source.length }]
        : statementRanges(source)
      this.originalRangeCache = { source, ranges }
    }
    return this.originalRangeCache.ranges
  }

  private ranges(source: string): ReturnType<typeof statementRanges> {
    if (this.rangeCache?.source !== source) {
      const ranges = (this.isSlsTarget() || looksLikeSlsQuery(source)) && source.trim().length > 0
        ? [{ from: 0, start: 0, to: source.length }]
        : statementRanges(source)
      this.rangeCache = { source, ranges }
    }
    return this.rangeCache.ranges
  }

  private syncSelection(): boolean {
    const activeCode = this.originalHints.activeCode ?? this.fence.code
    const offsets = this.open ? this.editor?.selection() ?? null : readSourceSelection(activeCode)
    let sql: string | null = null
    if (offsets !== null && offsets !== 'cross-fence') {
      const source = this.open ? this.editor?.text ?? this.sql : activeCode.textContent ?? ''
      const ranges = this.open ? this.ranges(source) : this.originalRanges(source)
      const match = ranges === null ? null : statementForSelection(ranges, offsets.from, offsets.to)
      if (match !== null) sql = source.slice(match.from, match.to)
    }
    const blocked = offsets !== null && sql === null
    const changed = sql !== this.selection || blocked !== this.selectionBlocked
    this.selection = sql
    this.selectionBlocked = blocked
    return changed
  }

  private canRunStatement(): boolean {
    return !this.disposed && this.controller === null && !this.loadingDatabases && this.connection !== ''
      && !(this.isSlsTarget() && this.database === '')
      && !(this.isDmsTarget() && this.database === '')
  }

  /** Switch the SQL source without losing the draft or undo history. */
  private setMode(open: boolean): void {
    if (open === this.open || this.disposed) return
    if (open && this.editor === null) {
      if (this.editorHost === null) return
      this.editor = new SqlEditor(this.editorHost, this.deps.copy.dictionary, {
        onInput: () => { this.onDraftInput() },
        onExit: () => { this.setMode(false) },
        onRun: () => { void this.run() },
        onRunStatement: sql => { void this.run(sql) },
        canRunStatement: () => this.open && this.canRunStatement(),
      }, { catalog: this.deps.catalog, target: () => this.completionTarget() })
      this.draft ??= this.sql
      this.editor.text = this.draft
      this.editor.setWrap(this.wrapSql)
    }
    this.open = open
    this.syncSelection()
    this.hideBlock(open)
    if (open) this.refreshEditorTarget()
    else this.editor?.targetChanged()
    flushSync(() => { this.render() })
    if (open) this.editor?.focus()
    else this.modeButton?.focus({ preventScroll: true })
  }

  /** Resolve the catalog database without changing the SQL execution target. */
  private completionTarget() {
    const fallback = this.targets.find(target => target.id === this.connection)?.database
    return { connectionId: this.connection, database: this.database || fallback || null }
  }

  /** Invalidate old candidates and prefetch the new target's metadata. */
  private refreshEditorTarget(): void {
    if (!this.open || this.editor === null) return
    this.editor.targetChanged()
    if (!this.deps.config.completion || this.loadingDatabases) return
    const target = this.completionTarget()
    if (target.database !== null) void this.deps.catalog.tables(target)
    for (const ref of extractTableRefs(this.editor.text, 8)) {
      if (target.database !== null || ref.schema !== null) void this.deps.catalog.columns(target, ref.qualified)
    }
  }

  /** Throw the edits away and edit the reply's SQL again. */
  private revertDraft(): void {
    if (this.editor === null) return
    this.editor.text = this.sql
    this.onDraftInput()
    this.editor.focus()
  }

  /** Publish changes to the draft or the executable selection. */
  private onDraftInput(): void {
    if (this.disposed || this.editor === null) return
    const text = this.editor.text
    const changed = this.syncSelection()
    if (this.draft === text && !changed) return
    this.draft = text
    this.render()
  }

  /** Hide the original without altering the host's code or React ownership. */
  private hideBlock(hidden: boolean): void {
    if (hidden) this.fence.card.dataset.dsbEditing = 'true'
    else delete this.fence.card.dataset.dsbEditing
  }

  /** Populate the connection picker, restoring the last valid choice. */
  private async fillConnections(): Promise<void> {
    const payload = await this.deps.connections()
    await this.applyConnections(payload)
  }

  /**
   * Apply a fresh connections payload (from initial load, manual refresh, or
   * page-level recovery broadcast). Preserves an already-valid selection.
   * @param payload - latest connections response from the Host.
   */
  async applyConnections(payload: ConnectionsPayload): Promise<void> {
    if (this.disposed) return
    const d = this.deps.copy.dictionary
    this.loadingTargets = false
    if (!payload.ok) {
      this.connectionError = {
        headline: failureHeadline(d, payload.failure.code),
        detail: failureDetail(d, payload.failure.code, payload.failure.detail, this.deps.config.maxStatements),
      }
      this.render()
      return
    }
    const dmsWarning = payload.warnings?.find(warning => warning.source === 'dms' && warning.code === 'auth-required')
    this.dmsAuthRequired = dmsWarning !== undefined
    const dmsDirective = extractDmsDirective(this.sql)
    const hasDmsTarget = payload.targets.some(target => target.source === 'dms' || isDmsConnectionId(target.id))
    if (dmsDirective.target !== null && this.dmsAuthRequired && !hasDmsTarget) {
      this.connectionError = {
        headline: failureHeadline(d, 'auth-required'),
        detail: failureDetail(d, 'auth-required', dmsWarning?.detail ?? '', this.deps.config.maxStatements),
      }
    } else {
      this.connectionError = null
    }
    if (payload.targets.length === 0) {
      this.targets = []
      this.connection = ''
      this.databases = []
      this.database = ''
      this.render()
      return
    }
    const previous = this.connection
    this.targets = payload.targets
    const keepCurrent = previous !== '' && this.targets.some(target => target.id === previous)
    if (keepCurrent) {
      this.connection = previous
    } else {
      const parsed = parseSlsQuery(this.sql)
      const wantsSls = this.fence.isSls === true || parsed.project !== null || parsed.logstore !== null
      const wantsDms = !wantsSls && dmsDirective.target !== null
      if (wantsSls) {
        const slsTargets = this.targets.filter(target => target.type === 'sls')
        const directiveMatch = parsed.project === null
          ? undefined
          : slsTargets.find(target => target.name === parsed.project && (parsed.region === null || target.host === parsed.region))
            ?? slsTargets.find(target => target.name === parsed.project)
        const remembered = this.databasePrefs.lastSlsConnection()
        const rememberedMatch = remembered === null ? undefined : slsTargets.find(target => target.id === remembered)
        const defaultProject = this.deps.config.sls?.defaultProject ?? null
        const defaultMatch = defaultProject === null ? undefined : slsTargets.find(target => target.name === defaultProject)
        this.connection = directiveMatch?.id ?? rememberedMatch?.id ?? defaultMatch?.id ?? slsTargets[0]?.id ?? this.targets[0]?.id ?? ''
      } else if (wantsDms) {
        const dmsTargets = this.targets.filter(target => target.source === 'dms' || isDmsConnectionId(target.id))
        const needle = dmsDirective.target?.trim().toLowerCase() ?? ''
        const directiveMatch = needle === ''
          ? undefined
          : needle === 'prod'
            ? dmsTargets.find(target => isProdEnvType(target.env))
            : dmsTargets.find(target =>
              target.id.toLowerCase() === needle
              || target.name.toLowerCase() === needle
              || (target.env ?? '').toLowerCase() === needle)
              ?? dmsTargets.find(target => target.name.toLowerCase().includes(needle))
        const remembered = this.databasePrefs.lastDmsConnection()
        const rememberedMatch = remembered === null ? undefined : dmsTargets.find(target => target.id === remembered)
        this.connection = directiveMatch?.id ?? rememberedMatch?.id ?? dmsTargets[0]?.id ?? this.targets[0]?.id ?? ''
      } else {
        const remembered = this.databasePrefs.lastConnection()
        const configured = this.deps.config.defaultConnectionId
        const match = [remembered, configured]
          .find((id): id is string => id !== null && this.targets.some(target => target.id === id))
        const firstDbx = this.targets.find(target => target.type !== 'sls' && target.source !== 'dms' && !isDmsConnectionId(target.id))
        this.connection = match ?? firstDbx?.id ?? this.targets[0]?.id ?? ''
      }
    }
    if (!keepCurrent || this.databases.length === 0 || this.databaseError !== null) {
      await this.refreshDatabases()
    } else {
      this.render()
    }
  }

  /** Refresh the inline status snapshot for the active DMS change order. */
  private async refreshActiveOrder(): Promise<void> {
    if (this.disposed || this.activeOrder === null || this.orderRefreshing) return
    const orderId = this.activeOrder.orderId
    this.orderRefreshing = true
    this.render()
    try {
      const payload = await fetchDmsOrderDetail(orderId)
      if (!this.disposed && payload.ok && this.activeOrder?.orderId === orderId) {
        this.activeOrder = payload.order
      }
    } catch {
      // Keep the last known order snapshot when refresh fails transiently.
    } finally {
      this.orderRefreshing = false
      if (!this.disposed) this.render()
    }
  }

  /** Trigger a manual refresh of DBX connections and databases. */
  private async manualRefreshConnections(): Promise<void> {
    if (this.disposed) return
    this.loadingTargets = true
    this.databaseError = null
    this.render()
    if (this.deps.refreshConnections !== undefined) {
      await this.deps.refreshConnections()
      return
    }
    const payload = await this.deps.connections(true)
    await this.applyConnections(payload)
  }

  /** Open the active SQL statement inside the DBX desktop application. */
  private async handoffToDbx(): Promise<void> {
    if (this.disposed || this.connection === '') return
    if (this.dbxTimer !== null) window.clearTimeout(this.dbxTimer)
    this.dbxStatus = 'busy'
    this.render()
    try {
      const payload = await openInDbx({
        sql: this.effectiveSql(),
        connectionId: this.connection,
        database: this.database || null,
      })
      if (this.disposed) return
      this.dbxStatus = payload.ok ? 'ok' : 'error'
    } catch {
      if (this.disposed) return
      this.dbxStatus = 'error'
    }
    this.render()
    this.dbxTimer = window.setTimeout(() => {
      if (this.disposed) return
      this.dbxStatus = 'idle'
      this.render()
    }, 3000)
  }

  /** Load the database list, ignoring responses from superseded selections. */
  private async refreshDatabases(): Promise<void> {
    const load = ++this.databaseLoad
    const connectionId = this.connection
    this.database = ''
    this.databases = []
    this.databaseError = null
    this.loadingDatabases = connectionId !== ''
    this.refreshEditorTarget()
    this.render()
    if (connectionId === '') return
    const isSls = this.isSlsTarget(connectionId)
    const isDms = this.isDmsTarget(connectionId)
    const parsed = isSls ? parseSlsQuery(this.sql) : null
    const dmsDirective = isDms ? extractDmsDirective(this.sql) : null
    const remembered = this.databasePrefs.get(connectionId)
    const wanted = isSls
      ? parsed?.logstore ?? (remembered === undefined ? this.deps.config.sls?.defaultLogstore ?? null : remembered)
      : isDms
        ? dmsDirective?.database ?? (remembered === undefined ? null : remembered)
        : remembered === undefined ? this.deps.config.defaultDatabase : remembered
    const payload = await listDatabases(connectionId).catch((error: unknown) => ({
      ok: false as const,
      failure: { code: 'gateway-error' as const, detail: error instanceof Error ? error.message : String(error) },
    }))
    if (this.disposed || load !== this.databaseLoad) return
    if (payload.ok) {
      this.databaseError = null
      this.databases = payload.databases
    } else {
      this.databaseError = payload.failure.detail || failureHeadline(this.deps.copy.dictionary, payload.failure.code)
      this.databases = wanted === null ? [] : [wanted]
    }
    if (wanted !== null && this.databases.includes(wanted)) this.database = wanted
    else if ((isSls || isDms) && this.databases.length > 0) this.database = this.databases[0] ?? ''
    else if (wanted !== null && remembered !== undefined) this.databasePrefs.set(connectionId, null)
    this.loadingDatabases = false
    this.refreshEditorTarget()
    this.render()
  }

  /** Re-run the last base SELECT with server-side WHERE/ORDER BY/LIMIT/OFFSET pushdown. */
  private async runPushdown(spec: PushdownSpec): Promise<void> {
    if (this.baseRun === null) return
    const wrapped = buildPushdownSql(this.baseRun.sql, spec)
    if (wrapped === null) return
    const limit = spec.limit ?? this.maxRows
    const offset = spec.offset ?? 0
    const page = Math.floor(offset / Math.max(1, limit)) + 1
    await this.runInternal(wrapped, this.baseRun.connectionId, this.baseRun.database, {
      baseSql: this.baseRun.sql,
      pushdownActive: true,
      page,
      pageSize: limit,
    })
  }

  /** Run, or cancel the run already in flight. */
  private async run(statement?: string): Promise<void> {
    if (this.controller !== null) {
      if (statement === undefined) this.controller.abort()
      return
    }
    if (this.disposed || this.loadingDatabases || this.connection === '') return
    if ((this.isSlsTarget() || this.isDmsTarget()) && this.database === '') return
    const connectionId = this.connection
    const selectionChanged = this.syncSelection()
    if (statement === undefined && this.selectionBlocked) {
      if (selectionChanged) this.render()
      return
    }
    const sql = statement ?? this.effectiveSql()
    const database = this.database || null
    this.baseRun = { sql, connectionId, database }
    await this.runInternal(sql, connectionId, database, {
      baseSql: sql,
      pushdownActive: false,
      page: 1,
      pageSize: this.maxRows,
    })
  }

  /** Execute one SQL payload against the Host and update the result panel. */
  private async runInternal(
    sql: string,
    connectionId: string,
    database: string | null,
    meta: { readonly baseSql: string; readonly pushdownActive: boolean; readonly page: number; readonly pageSize: number },
  ): Promise<void> {
    if (this.controller !== null) this.controller.abort()
    const d = this.deps.copy.dictionary
    const controller = new AbortController()
    this.controller = controller
    this.catalog?.abort()
    this.catalog = null
    this.render()
    this.panel.showBusy()
    const targetInfo = this.targets.find(target => target.id === connectionId)
    const isSls = this.isSlsTarget(connectionId)
    const isDms = this.isDmsTarget(connectionId)
    try {
      const payload = await executeSql({
        sql,
        connectionId,
        database,
        maxRows: this.maxRows,
        ...(isSls ? { timeRange: this.timeRange.trim() || null } : {}),
      }, controller.signal)
      if (this.disposed) return
      if (controller.signal.aborted) {
        this.panel.showCancelled()
      } else if (payload.ok) {
        const inlineMeta = payload.result.columnMeta ?? []
        this.panel.show(payload.result, {
          connectionId,
          database,
          tables: isSls ? (database ? [database] : []) : extractTableRefs(meta.baseSql).map(table => table.qualified),
          engine: targetInfo?.type ?? (isSls ? 'sls' : null),
          baseSql: meta.baseSql,
          pushdownActive: meta.pushdownActive,
          page: meta.page,
          pageSize: meta.pageSize,
        })
        if (inlineMeta.length > 0) {
          this.panel.setColumnMeta(inlineMeta)
        }
        const shouldEnrich = isDms
          ? this.deps.config.dms?.columnMetadata === true
          : this.deps.config.columnMetadata === true
        if (!isDms && this.deps.config.columnMetadata === undefined) {
          this.panel.setColumnMetaStale()
        } else if (shouldEnrich && payload.result.columns.length > 0) {
          void this.enrich(meta.baseSql, connectionId, database, inlineMeta)
        }
      } else {
        this.panel.showFailure(
          failureHeadline(d, payload.failure.code),
          failureDetail(d, payload.failure.code, payload.failure.detail, this.deps.config.maxStatements),
          failureHint(d, payload.failure.detail),
        )
      }
    } catch (error) {
      if (this.disposed) return
      if (controller.signal.aborted) {
        this.panel.showCancelled()
      } else {
        this.panel.showFailure(d.gatewayError, error instanceof Error ? error.message : String(error))
      }
    } finally {
      if (this.controller === controller) this.controller = null
      if (!this.disposed) this.render()
    }
  }

  /**
   * Ask the catalog for the column facts of the tables this statement names.
   * The rows are already on screen, so this never blocks or fails the run.
   */
  private async enrich(
    sql: string,
    connectionId: string,
    database: string | null,
    inlineMeta: readonly ColumnMeta[] = [],
  ): Promise<void> {
    const controller = new AbortController()
    this.catalog = controller
    try {
      const payload = await describeColumns({ sql, connectionId, database }, controller.signal)
      if (this.disposed || this.catalog !== controller) return
      if (payload.ok) {
        if (inlineMeta.length > 0) {
          const seen = new Set(inlineMeta.map(col => col.name.toLowerCase()))
          const merged = [...inlineMeta, ...payload.columns.filter(col => !seen.has(col.name.toLowerCase()))]
          this.panel.setColumnMeta(merged, payload.failures)
        } else {
          this.panel.setColumnMeta(payload.columns, payload.failures)
        }
      } else if (inlineMeta.length === 0) {
        this.panel.setColumnMetaFailure(payload.failure.detail)
      }
    } catch {
      // A catalog that cannot answer only costs the header its type lines.
    } finally {
      if (this.catalog === controller) this.catalog = null
    }
  }

}
