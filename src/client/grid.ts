/**
 * Result presentation for one run: a grid with annotated headers, multi-column
 * filter bar, distinct-value checklists, multi-sort, column pinning, row
 * virtualization, multi-cell selection with aggregation stats, context menu,
 * vertical record view, cell inspector, JSON/text views, copy & file export,
 * and optional server-side query pushdown.
 *
 * The grid is built from divs with explicit column widths rather than a table.
 * Only the parsed {@link ResultSet} reaches this module; every reader change
 * lives in this panel and the result itself is never rewritten.
 *
 * @module dsh-sqlboy/client/grid
 */

import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import type { Root } from 'react-dom/client'
import { formatCellJson, highlightCellJson } from './cell-json.js'
import { ResultToolbar } from './result-view.js'
import { fitColumnWidth, isNumericType, looksNumeric } from '../domain/column-fit.js'
import type { ColumnMeta } from '../domain/column-meta.js'
import { isDmsConnectionId } from '../domain/dms-target.js'
import type { ResultCell, ResultSet } from '../domain/result-set.js'
import { canPushdownSelect, identifierQuoteForEngine, sqlLiteral } from '../domain/sql-pushdown.js'
import type { PushdownFilter, PushdownSort, PushdownSpec } from '../domain/sql-pushdown.js'
import {
  downloadTextFile,
  formatColumnInList,
  formatCsv,
  formatInsert,
  formatJson,
  formatMarkdown,
  formatRowInsert,
  formatRowJson,
  formatTsv,
  formatValues,
} from './format.js'
import { buildFilterBuilderPopover } from './grid-filter-builder.js'
import {
  applyWidth,
  buildColumnContextMenu,
  buildColumnValueFilterPopover,
  buildHeaderCell,
  FILTER_OPERATORS,
} from './grid-header.js'
import type { HeaderDeps } from './grid-header.js'
import {
  applyView,
  collectCrossFilteredDistinctValues,
  computeSelectionStats,
  effectiveFilters,
  effectiveSorts,
  GridView,
  isFilterEnabled,
} from './grid-view.js'
import type { ColumnFilter, SortDirection } from './grid-view.js'
import { fill, type CopyKey } from './i18n.js'
import { displayTimestamp, isTimestampColumn, timestampFormatter } from './timestamp.js'
import { Popover } from './popover.js'

/** View the panel currently shows. */
export type ResultView = 'table' | 'json' | 'text'

/** Copy formats offered by the panel. */
export type CopyFormat = 'tsv' | 'json' | 'markdown' | 'values'

/** File export formats offered by the panel. */
export type ExportFormat = 'csv' | 'json' | 'insert'

/** Labels the panel needs from the card. */
export interface GridCopy {
  readonly dictionary: Record<CopyKey, string>
}

/** Callbacks for server-side filter/sort/pagination pushdown. */
export interface PushdownHandlers {
  /** Re-run the base SQL with server-side filters/sorts/pagination. */
  readonly onApply: (spec: PushdownSpec) => void
  /** Restore the original SQL without pushdown. */
  readonly onReset: () => void
}

/** Font the grid cells use, mirrored for measuring. */
const CELL_FONT = '12px ui-monospace, SFMono-Regular, Menlo, monospace'

/** Rows sampled when sizing a column. */
const SAMPLE_ROWS = 40

/** Width of the sticky row-number gutter in pixels. */
const ROWNO_WIDTH = 46

/** Row count above which vertical windowing activates. */
const VIRTUAL_THRESHOLD = 120

/** Nominal row height in pixels for virtualized grids. */
const VIRTUAL_ROW_HEIGHT = 27

/** Extra rows rendered above and below the viewport. */
const VIRTUAL_OVERSCAN = 15

/** One canvas context reused for measuring: cheap and layout-free. */
let measureContext: CanvasRenderingContext2D | null = null

/**
 * Pixel width of one string in the grid's font.
 * @param text - text to measure.
 * @returns the width in pixels.
 */
function measure(text: string): number {
  if (measureContext === null) {
    measureContext = document.createElement('canvas').getContext('2d')
    if (measureContext !== null) measureContext.font = CELL_FONT
  }
  if (measureContext === null) return text.length * 7
  return measureContext.measureText(text).width
}

/** Connection and table candidates from the executed SQL, not the current pickers. */
export interface TableTarget {
  readonly connectionId: string
  readonly database: string | null
  readonly tables: readonly string[]
  readonly engine?: string | null | undefined
  readonly baseSql?: string | undefined
  readonly pushdownActive?: boolean | undefined
  readonly page?: number | undefined
  readonly pageSize?: number | undefined
}

/** Rectangular cell range in display coordinates (visible rows & columns). */
interface CellRange {
  readonly anchorRow: number
  readonly anchorCol: number
  readonly endRow: number
  readonly endCol: number
}

/** Normalized bounds of a rectangular selection. */
function rangeBounds(range: CellRange): { r1: number; r2: number; c1: number; c2: number } {
  return {
    r1: Math.min(range.anchorRow, range.endRow),
    r2: Math.max(range.anchorRow, range.endRow),
    c1: Math.min(range.anchorCol, range.endCol),
    c2: Math.max(range.anchorCol, range.endCol),
  }
}

/** Format an aggregation number cleanly without noisy floating-point tails. */
function formatStatNumber(value: number): string {
  if (Number.isInteger(value)) return value.toLocaleString()
  return Number(value.toPrecision(10)).toLocaleString(undefined, { maximumFractionDigits: 4 })
}

/** The result panel under one SQL card. */
export class ResultPanel {
  /** Root element the card appends. */
  readonly element: HTMLElement
  private readonly filterBar: HTMLElement
  private readonly quickSearchInput: HTMLInputElement
  private readonly filterChips: HTMLElement
  private readonly filterMeta: HTMLElement
  private readonly body: HTMLElement
  private readonly statsBar: HTMLElement
  private readonly head: Root
  private readonly notice: HTMLElement
  private readonly recordDialog: HTMLDialogElement
  private state: 'idle' | 'busy' | 'ok' | 'error' | 'cancelled' = 'idle'
  private copyState: 'idle' | 'copied' | 'failed' = 'idle'
  private copyTimer: number | null = null
  private copyRevision = 0
  private readonly view = new GridView()
  private readonly popover = new Popover()
  private readonly widths = new Map<number, number>()
  private result: ResultSet | null = null
  private tableTarget: TableTarget | undefined
  private timestampColumns = new Set<number>()
  private readonly dateFormatter = timestampFormatter()
  private catalog: readonly ColumnMeta[] = []
  private catalogNotice = ''
  private viewName: ResultView = 'table'
  private infoLines = true
  private selection: CellRange | null = null
  private draggingSelection = false
  private currentRows: readonly (readonly ResultCell[])[] = []
  private currentVisibleCols: readonly number[] = []
  private virtualScrollCleanup: (() => void) | null = null
  private recordRowIndex = 0
  private recordFieldFilter = ''

  /**
   * @param copy - active dictionary.
   * @param pushdown - optional server-side pushdown callbacks.
   */
  constructor(private readonly copy: GridCopy, private readonly pushdown?: PushdownHandlers) {
    this.element = document.createElement('div')
    this.element.className = 'dsb-result'
    this.element.hidden = true
    this.element.tabIndex = -1
    const controls = document.createElement('div')
    this.head = createRoot(controls)

    // Persistent filter bar so quick search keeps focus while typing.
    this.filterBar = document.createElement('div')
    this.filterBar.className = 'dsb-filter-bar'
    this.filterBar.setAttribute('role', 'region')
    this.filterBar.setAttribute('aria-label', copy.dictionary.filterBarLabel)
    this.filterBar.hidden = true

    this.quickSearchInput = document.createElement('input')
    this.quickSearchInput.type = 'search'
    this.quickSearchInput.className = 'dsb-input dsb-quick-search'
    this.quickSearchInput.placeholder = copy.dictionary.quickSearchPlaceholder
    this.quickSearchInput.setAttribute('aria-label', copy.dictionary.quickSearchPlaceholder)
    this.quickSearchInput.addEventListener('input', () => {
      this.view.setQuickSearch(this.quickSearchInput.value)
      this.renderBody()
    })
    this.quickSearchInput.addEventListener('keydown', event => {
      if (event.key === 'Escape' && this.quickSearchInput.value.length > 0) {
        event.stopPropagation()
        this.quickSearchInput.value = ''
        this.view.setQuickSearch('')
        this.renderBody()
      }
    })

    this.filterChips = document.createElement('div')
    this.filterChips.className = 'dsb-filter-chips'
    this.filterMeta = document.createElement('div')
    this.filterMeta.className = 'dsb-filter-meta'
    this.filterBar.append(this.quickSearchInput, this.filterChips, this.filterMeta)

    this.body = document.createElement('div')
    this.body.className = 'dsb-scroll'
    this.statsBar = document.createElement('div')
    this.statsBar.className = 'dsb-stats-bar'
    this.statsBar.hidden = true
    this.notice = document.createElement('div')
    this.notice.className = 'dsb-notice'
    this.notice.hidden = true

    this.recordDialog = document.createElement('dialog')
    this.recordDialog.className = 'dsb-table-dialog dsb-record-dialog'

    this.element.append(controls, this.filterBar, this.body, this.statsBar, this.notice, this.recordDialog)
    this.element.addEventListener('keydown', this.onKeyDown)
    window.addEventListener('pointerup', this.onPointerUp)
  }

  private readonly onPointerUp = (): void => {
    this.draggingSelection = false
  }

  private readonly onKeyDown = (event: KeyboardEvent): void => {
    if (this.state !== 'ok' || this.result === null) return
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'f') {
      if (this.viewName === 'table' && !this.filterBar.hidden) {
        event.preventDefault()
        this.quickSearchInput.focus()
        this.quickSearchInput.select()
      }
      return
    }
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'c') {
      const target = event.target
      if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) return
      const nativeSelection = window.getSelection()?.toString() ?? ''
      if (nativeSelection.length > 0) return
      if (this.selection !== null && this.viewName === 'table') {
        event.preventDefault()
        void this.copyTextValue(this.selectedRangeTsv())
      }
    }
  }

  /** Show a successful result. */
  show(result: ResultSet, target?: TableTarget): void {
    this.tableTarget = target
    this.result = result
    this.timestampColumns = new Set(result.columns.flatMap((name, index) =>
      isTimestampColumn(name, result.rows.map(row => row[index])) ? [index] : []))
    if (target?.pushdownActive !== true) {
      this.view.reset()
      this.quickSearchInput.value = ''
    }
    this.widths.clear()
    this.selection = null
    this.setState('ok')
    this.renderBody()
  }

  /**
   * Attach the catalog entries resolved for this result.
   * @param columns - entries matched to result columns by name.
   * @param failures - verbatim text for tables the catalog could not describe.
   */
  setColumnMeta(columns: readonly ColumnMeta[], failures: readonly string[] = []): void {
    this.catalog = columns
    this.catalogNotice = columns.length === 0 && failures.length > 0
      ? fill(this.copy.dictionary.catalogFailed, { reason: failures[0] ?? '' })
      : ''
    this.widths.clear()
    if (this.viewName === 'table') this.renderBody()
    else this.renderNoticesIfReady()
  }

  /**
   * Report that the catalog could not be read, so plain headers are explained
   * rather than silently degraded.
   * @param detail - the status or message the request failed with.
   */
  setColumnMetaFailure(detail: string): void {
    this.catalog = []
    this.catalogNotice = fill(this.copy.dictionary.catalogFailed, { reason: detail })
    this.renderBody()
  }

  /** Report that the Host half is older than this client, so headers stay plain. */
  setColumnMetaStale(): void {
    this.catalog = []
    this.catalogNotice = this.copy.dictionary.catalogStale
    this.renderBody()
  }

  /** Forget the catalog entries, for example when a run failed. */
  clearColumnMeta(): void {
    this.catalog = []
    this.catalogNotice = ''
  }

  /**
   * Show a failure.
   * @param headline - localized sentence for the failure code.
   * @param detail - verbatim external text, or an empty string when the headline says it all.
   * @param hint - localized next step for a fixable error, or an empty string.
   */
  showFailure(headline: string, detail: string, hint = ''): void {
    this.showOutcome('error', headline, detail, hint)
  }

  /** Report that the browser stopped waiting for results. */
  showCancelled(): void {
    const d = this.copy.dictionary
    this.showOutcome('cancelled', d.cancelled, d.cancelledHint, '')
  }

  private showOutcome(state: 'error' | 'cancelled', headline: string, detail: string, hint: string): void {
    this.result = null
    this.clearVirtualScroll()
    this.clearColumnMeta()
    this.setState(state)
    this.popover.close()
    this.filterBar.hidden = true
    this.statsBar.hidden = true
    this.body.replaceChildren()
    this.notice.hidden = false
    this.notice.dataset.tone = state === 'error' ? 'error' : 'info'
    const strongEl = document.createElement('strong')
    strongEl.textContent = detail.length === 0 ? headline : headline + ': '
    if (detail.length === 0) {
      this.notice.replaceChildren(strongEl)
      return
    }
    const text = document.createElement('span')
    text.textContent = detail
    if (hint.length === 0) {
      this.notice.replaceChildren(strongEl, text)
      return
    }
    this.notice.replaceChildren(strongEl, text, plain(hint))
  }

  /** Replace stale data and actions while this run is in flight. */
  showBusy(): void {
    this.result = null
    this.clearVirtualScroll()
    this.clearColumnMeta()
    this.popover.close()
    this.filterBar.hidden = true
    this.statsBar.hidden = true
    this.body.replaceChildren()
    this.body.scrollTo(0, 0)
    this.notice.hidden = true
    this.setState('busy')
  }

  /** Remove listeners, open popover, and detach the element. */
  dispose(): void {
    this.clearCopy()
    this.clearVirtualScroll()
    this.element.removeEventListener('keydown', this.onKeyDown)
    window.removeEventListener('pointerup', this.onPointerUp)
    this.popover.dispose()
    this.head.unmount()
    this.element.remove()
  }

  private clearVirtualScroll(): void {
    this.virtualScrollCleanup?.()
    this.virtualScrollCleanup = null
  }

  private clearCopy(): void {
    this.copyRevision += 1
    if (this.copyTimer !== null) window.clearTimeout(this.copyTimer)
    this.copyTimer = null
    this.copyState = 'idle'
  }

  private setState(state: typeof this.state): void {
    this.clearCopy()
    this.state = state
    this.element.hidden = state === 'idle'
    this.element.dataset.state = state
    this.renderHead()
  }

  private renderNoticesIfReady(): void {
    if (this.result !== null) this.renderNotices(this.result)
    this.renderHead()
  }

  private renderHead(): void {
    const d = this.copy.dictionary
    const result = this.result
    const title = this.state === 'busy' ? d.running : this.state === 'error' ? d.error : this.state === 'cancelled' ? d.cancelled
      : result === null || result.columns.length === 0 ? d.resultView : String(result.rowCount) + ' ' + d.rows
    const summary = result === null ? '' : [
      result.affectedRows === null ? null : String(result.affectedRows) + ' ' + d.affected,
      d.elapsed + ' ' + String(result.elapsedMs) + ' ms',
    ].filter(part => part !== null).join(' · ')
    this.head.render(createElement(ResultToolbar, {
      copy: d, state: this.state, title, summary, view: this.viewName, info: this.infoLines,
      tableTarget: this.tableTarget,
      hasCatalog: this.catalog.length > 0,
      canReset: this.view.isActive,
      copyState: this.copyState,
      totalColumns: result?.columns.length ?? 0,
      hiddenColumns: this.view.current.hidden.length,
      onView: view => {
        if (this.state !== 'ok' || this.viewName === view) return
        this.viewName = view
        this.renderBody()
        this.body.scrollTo(0, 0)
      },
      onInfo: () => {
        this.infoLines = !this.infoLines
        this.widths.clear()
        this.renderBody()
      },
      onReset: () => {
        this.view.reset()
        this.quickSearchInput.value = ''
        this.widths.clear()
        this.renderBody()
      },
      onCopy: format => { void this.copyCurrent(format) },
      onOpenColumns: anchor => { this.openColumnsPicker(anchor) },
      onExport: format => { this.exportCurrent(format) },
    }))
  }

  /** Update the persistent filter bar chips, Filter Builder button, logic toggle, and server pushdown actions. */
  private renderFilterBar(result: ResultSet, shownCount: number): void {
    const showBar = this.state === 'ok' && this.viewName === 'table' && result.columns.length > 0
    this.filterBar.hidden = !showBar
    if (!showBar) return

    const d = this.copy.dictionary
    const state = this.view.current
    const filters = effectiveFilters(state)
    const enabledFilters = filters.filter(isFilterEnabled)
    const enabledConditionCount = this.view.conditionFilters().filter(isFilterEnabled).length
    const sorts = effectiveSorts(state)

    if (this.quickSearchInput.value !== (state.quickSearch ?? '')) {
      this.quickSearchInput.value = state.quickSearch ?? ''
    }

    this.filterChips.replaceChildren()

    // DBX-style Filter Builder trigger button with active filter count badge
    const builderBtn = document.createElement('button')
    builderBtn.type = 'button'
    builderBtn.className = 'dsb-action dsb-filter-btn'
    const activeCount = this.view.activeFilterCount
    if (activeCount > 0) builderBtn.dataset.active = 'true'
    const builderIcon = document.createElement('span')
    builderIcon.className = 'dsb-filter-btn-icon'
    builderIcon.setAttribute('aria-hidden', 'true')
    builderIcon.innerHTML = '<svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"><path d="M2 3h12l-4.6 5.2v4.3l-2.8 1.2V8.2L2 3z"/></svg>'
    const builderLabel = document.createElement('span')
    builderLabel.textContent = d.filterBuilder
    builderBtn.append(builderIcon, builderLabel)
    if (activeCount > 0) {
      const badge = document.createElement('span')
      badge.className = 'dsb-filter-badge'
      badge.textContent = String(activeCount)
      builderBtn.append(badge)
    }
    builderBtn.addEventListener('click', () => { this.openFilterBuilderPopover(result, builderBtn) })
    this.filterChips.append(builderBtn)

    if (enabledConditionCount >= 2) {
      const logicBtn = document.createElement('button')
      logicBtn.type = 'button'
      logicBtn.className = 'dsb-filter-logic'
      const isOr = state.filterLogic === 'or'
      logicBtn.textContent = isOr ? d.orLogic : d.andLogic
      logicBtn.title = d.filterLogicHint
      logicBtn.addEventListener('click', () => {
        this.view.setFilterLogic(isOr ? 'and' : 'or')
        this.renderBody()
      })
      this.filterChips.append(logicBtn)
    }

    for (const filter of filters) {
      this.filterChips.append(this.buildFilterChip(result, filter))
    }

    if (state.filter !== null && state.filter.text.length > 0) {
      const chip = document.createElement('span')
      chip.className = 'dsb-filter-chip'
      const label = document.createElement('span')
      label.className = 'dsb-chip-text'
      label.textContent = `${result.columns[state.filter.index] ?? '?'} ~ ${state.filter.text}`
      const remove = document.createElement('button')
      remove.type = 'button'
      remove.className = 'dsb-chip-remove'
      remove.textContent = '×'
      remove.setAttribute('aria-label', d.filterClear)
      remove.addEventListener('click', () => {
        this.view.setFilter(state.filter?.index ?? 0, null)
        this.renderBody()
      })
      chip.append(label, remove)
      this.filterChips.append(chip)
    }

    if (this.view.hasActiveFilter) {
      const clearBtn = document.createElement('button')
      clearBtn.type = 'button'
      clearBtn.className = 'dsb-link-btn'
      clearBtn.textContent = d.clearFilters
      clearBtn.addEventListener('click', () => {
        this.view.clearFilters()
        this.quickSearchInput.value = ''
        this.renderBody()
      })
      this.filterChips.append(clearBtn)
    }

    this.filterMeta.replaceChildren()
    if (this.view.hasActiveFilter) {
      const count = document.createElement('span')
      count.className = 'dsb-filter-count'
      count.textContent = fill(d.filterSummary, { shown: String(shownCount), total: String(result.rows.length) })
      this.filterMeta.append(count)
    }

    // Server-side pushdown & pagination controls when result is truncated on a wrappable SELECT.
    const target = this.tableTarget
    const canPushdown = this.pushdown !== undefined
      && target?.engine !== 'sls'
      && !isDmsConnectionId(target?.connectionId ?? '')
      && target?.baseSql !== undefined
      && canPushdownSelect(target.baseSql)
      && (result.truncated || target.pushdownActive === true)

    if (canPushdown) {
      const hasRules = enabledFilters.length > 0 || sorts.length > 0
      if (hasRules) {
        const pushBtn = document.createElement('button')
        pushBtn.type = 'button'
        pushBtn.className = 'dsb-action dsb-pushdown-btn'
        pushBtn.textContent = d.serverFilter
        pushBtn.title = d.serverFilterHint
        pushBtn.addEventListener('click', () => { this.triggerServerPushdown(result, 0) })
        this.filterMeta.append(pushBtn)
      }

      const page = target.page ?? 1
      const pageSize = target.pageSize ?? Math.max(result.rows.length, 100)
      if (target.pushdownActive === true || result.truncated) {
        const pager = document.createElement('span')
        pager.className = 'dsb-pager'
        if (page > 1) {
          const prev = document.createElement('button')
          prev.type = 'button'
          prev.className = 'dsb-action dsb-pager-btn'
          prev.textContent = d.prevPage
          prev.addEventListener('click', () => { this.triggerServerPushdown(result, (page - 2) * pageSize) })
          pager.append(prev)
        }
        if (target.pushdownActive === true) {
          const info = document.createElement('span')
          info.className = 'dsb-filter-count'
          info.textContent = fill(d.pageInfo, { page: String(page) })
          pager.append(info)
        }
        if (result.truncated) {
          const next = document.createElement('button')
          next.type = 'button'
          next.className = 'dsb-action dsb-pager-btn'
          next.textContent = d.nextPage
          next.addEventListener('click', () => { this.triggerServerPushdown(result, page * pageSize) })
          pager.append(next)
        }
        if (target.pushdownActive === true) {
          const resetBtn = document.createElement('button')
          resetBtn.type = 'button'
          resetBtn.className = 'dsb-link-btn'
          resetBtn.textContent = d.serverFilterReset
          resetBtn.addEventListener('click', () => { this.pushdown?.onReset() })
          pager.append(resetBtn)
        }
        if (pager.childElementCount > 0) this.filterMeta.append(pager)
      }
    }
  }

  /** Build a PushdownSpec from current enabled filters + sorts and invoke host pushdown. */
  private triggerServerPushdown(result: ResultSet, offset: number): void {
    if (this.pushdown === undefined) return
    const state = this.view.current
    const filters: PushdownFilter[] = effectiveFilters(state).filter(isFilterEnabled).map(filter => {
      const column = result.columns[filter.index] ?? ''
      const numeric = this.numericColumn(result, filter.index, this.metaFor(column))
      return {
        column,
        operator: filter.operator,
        value: filter.value,
        valueTo: filter.valueTo,
        values: filter.values,
        numeric,
      }
    }).filter(filter => filter.column.length > 0)

    const sorts: PushdownSort[] = effectiveSorts(state).map(sort => ({
      column: result.columns[sort.index] ?? '',
      direction: sort.direction,
    })).filter(sort => sort.column.length > 0)

    const limit = this.tableTarget?.pageSize ?? Math.max(result.rows.length, 100)
    this.pushdown.onApply({
      filters,
      logic: state.filterLogic ?? 'and',
      sorts,
      limit,
      offset,
      quote: identifierQuoteForEngine(this.tableTarget?.engine),
    })
  }

  /** Render one clickable + removable filter chip. */
  private buildFilterChip(result: ResultSet, filter: ColumnFilter): HTMLElement {
    const d = this.copy.dictionary
    const colName = result.columns[filter.index] ?? '?'
    const isValueFilter = filter.values !== undefined
    const chip = document.createElement('span')
    chip.className = isValueFilter ? 'dsb-filter-chip dsb-filter-chip-value' : 'dsb-filter-chip'
    if (filter.enabled === false) chip.dataset.disabled = 'true'

    const mainBtn = document.createElement('button')
    mainBtn.type = 'button'
    mainBtn.className = 'dsb-chip-main'
    if (filter.values !== undefined) {
      const preview = filter.values.slice(0, 2).map(value => (value === null ? 'NULL' : value === '' ? '""' : value)).join(', ')
      const more = filter.values.length > 2 ? ` +${String(filter.values.length - 2)}` : ''
      mainBtn.textContent = `${colName}: ${preview}${more}`
      mainBtn.title = d.openValueFilter + ': ' + colName
      mainBtn.addEventListener('click', () => {
        const headerFunnel = this.body.querySelector<HTMLElement>(`.dsb-th[data-column="${String(filter.index)}"] .dsb-th-filter`)
        this.openValueFilterPopover(filter.index, headerFunnel ?? chip)
      })
    } else {
      if (filter.operator === 'is_null') {
        mainBtn.textContent = `${colName} IS NULL`
      } else if (filter.operator === 'not_null') {
        mainBtn.textContent = `${colName} IS NOT NULL`
      } else if (filter.operator === 'between') {
        mainBtn.textContent = `${colName} ${filter.value ?? ''}..${filter.valueTo ?? ''}`
      } else {
        const opEntry = FILTER_OPERATORS.find(item => item.value === filter.operator)
        const opLabel = opEntry === undefined ? filter.operator : d[opEntry.key]
        mainBtn.textContent = `${colName} ${opLabel} ${filter.value ?? ''}`
      }
      mainBtn.title = d.filterBuilderTitle
      mainBtn.addEventListener('click', () => {
        this.openFilterBuilderPopover(result, chip)
      })
    }

    const remove = document.createElement('button')
    remove.type = 'button'
    remove.className = 'dsb-chip-remove'
    remove.textContent = '×'
    remove.setAttribute('aria-label', d.filterClear + ' ' + colName)
    remove.addEventListener('click', () => {
      this.view.removeFilter(filter.id)
      this.renderBody()
    })
    chip.append(mainBtn, remove)
    return chip
  }

  /** Open the DBX-style Filter Builder popover (multi-rule editor + local value filter summary). */
  private openFilterBuilderPopover(result: ResultSet, anchor: HTMLElement, seedColumnIndex?: number): void {
    const handle = buildFilterBuilderPopover({
      columns: result.columns,
      conditionFilters: this.view.conditionFilters(),
      valueFilters: this.view.valueFilters(),
      logic: this.view.current.filterLogic ?? 'and',
      seedColumnIndex,
      copy: this.copy.dictionary,
      onApply: (rules, logic) => {
        this.view.replaceConditionFilters(rules, logic)
        this.popover.close()
        this.renderBody()
      },
      onClearValueFilter: columnIndex => {
        this.view.removeColumnValueFilter(columnIndex)
        this.renderBody(true)
      },
      onClearAllValueFilters: () => {
        this.view.clearValueFilters()
        this.renderBody(true)
      },
      onEditValueFilter: columnIndex => {
        const headerFunnel = this.body.querySelector<HTMLElement>(`.dsb-th[data-column="${String(columnIndex)}"] .dsb-th-filter`)
        this.openValueFilterPopover(columnIndex, headerFunnel ?? anchor)
      },
      onCancel: () => { this.popover.close() },
    })
    this.popover.open(handle.element, anchor, { className: 'dsb-pop-fb' })
    handle.focusFirst()
  }

  /** Open the Columns Picker popover with search, visibility toggles, and pin controls. */
  private openColumnsPicker(anchor: HTMLElement): void {
    const result = this.result
    if (result === null) return
    const d = this.copy.dictionary
    const pane = document.createElement('div')
    pane.className = 'dsb-menu dsb-cols-picker'

    const topActions = document.createElement('div')
    topActions.className = 'dsb-distinct-head'
    const title = document.createElement('span')
    title.textContent = `${d.columnsPicker} (${String(result.columns.length - this.view.current.hidden.length)}/${String(result.columns.length)})`
    const controls = document.createElement('span')
    controls.className = 'dsb-distinct-controls'

    const showAllBtn = document.createElement('button')
    showAllBtn.type = 'button'
    showAllBtn.className = 'dsb-link-btn'
    showAllBtn.textContent = d.showAllColumns
    showAllBtn.addEventListener('click', () => {
      this.view.showAll()
      this.renderBody()
      renderList()
    })

    const invertBtn = document.createElement('button')
    invertBtn.type = 'button'
    invertBtn.className = 'dsb-link-btn'
    invertBtn.textContent = d.invertSelection
    invertBtn.addEventListener('click', () => {
      this.view.invertHidden(result.columns.length)
      this.renderBody()
      renderList()
    })

    controls.append(showAllBtn, invertBtn)
    topActions.append(title, controls)

    const search = document.createElement('input')
    search.type = 'search'
    search.className = 'dsb-input'
    search.placeholder = d.searchColumns
    search.setAttribute('aria-label', d.searchColumns)

    const list = document.createElement('div')
    list.className = 'dsb-distinct-list'

    const renderList = (): void => {
      const needle = search.value.trim().toLowerCase()
      title.textContent = `${d.columnsPicker} (${String(result.columns.length - this.view.current.hidden.length)}/${String(result.columns.length)})`
      list.replaceChildren()
      result.columns.forEach((colName, index) => {
        const meta = this.metaFor(colName)
        if (needle.length > 0 && !colName.toLowerCase().includes(needle) && !(meta?.comment ?? '').toLowerCase().includes(needle)) {
          return
        }
        const row = document.createElement('div')
        row.className = 'dsb-col-picker-item'
        const label = document.createElement('label')
        label.className = 'dsb-distinct-item'
        const cb = document.createElement('input')
        cb.type = 'checkbox'
        cb.checked = !this.view.isHidden(index)
        cb.addEventListener('change', () => {
          this.view.toggleHidden(index)
          this.renderBody()
          renderList()
        })
        const text = document.createElement('span')
        text.className = 'dsb-distinct-label'
        text.textContent = colName
        text.title = meta?.comment ? `${colName} · ${meta.comment}` : colName
        label.append(cb, text)

        const pinBtn = document.createElement('button')
        pinBtn.type = 'button'
        pinBtn.className = 'dsb-action dsb-copy-mini'
        const pinned = this.view.isPinned(index)
        pinBtn.setAttribute('aria-pressed', String(pinned))
        pinBtn.textContent = pinned ? d.unpinColumn : d.pinColumn
        pinBtn.addEventListener('click', () => {
          this.view.togglePin(index)
          this.renderBody()
          renderList()
        })

        row.append(label, pinBtn)
        list.append(row)
      })
    }

    search.addEventListener('input', renderList)
    renderList()
    pane.append(topActions, search, list)
    this.popover.open(pane, anchor, { className: 'dsb-pop-menu' })
    search.focus()
  }

  /**
   * Report everything that limits this result, in one place.
   * @param result - the result just shown.
   */
  private renderNotices(result: ResultSet): void {
    const d = this.copy.dictionary
    const notes: HTMLElement[] = []
    if (this.tableTarget?.pushdownActive === true) notes.push(strong(d.serverFilterActive))
    if (result.truncated) notes.push(strong(d.truncated))
    if (result.ragged) notes.push(plain(d.raggedRows))
    if (result.truncatedCells > 0) notes.push(plain(fill(d.truncatedCells, { count: String(result.truncatedCells) })))
    if (this.catalogNotice.length > 0) notes.push(plain(this.catalogNotice))
    if (result.messages.length > 0) notes.push(plain(d.serverMessages + ': ' + result.messages.join(' · ')))
    const state = this.view.current
    if (this.view.hasActiveFilter) {
      notes.push(plain(fill(d.filterSummary, {
        shown: String(applyView(result.rows, state).length),
        total: String(result.rows.length),
      })))
    } else if (state.hidden.length > 0) {
      notes.push(plain(fill(d.hiddenSummary, { count: String(state.hidden.length) })))
    }
    if (notes.length === 0) {
      this.notice.hidden = true
      this.notice.replaceChildren()
      return
    }
    this.notice.hidden = false
    this.notice.dataset.tone = 'info'
    this.notice.replaceChildren(...notes)
  }

  /** Draw the active view. */
  private renderBody(preservePopover = false): void {
    if (!preservePopover) this.popover.close()
    this.clearVirtualScroll()
    this.selection = null
    this.updateStatsBar()
    this.body.replaceChildren()
    this.renderHead()
    const result = this.result
    if (result === null) {
      this.filterBar.hidden = true
      return
    }
    const projected = this.projected(result)
    this.renderFilterBar(result, projected.rows.length)
    this.renderNotices(result)
    if (this.viewName === 'json') {
      this.body.append(this.pre(formatJson(projected)))
      return
    }
    if (this.viewName === 'text') {
      this.body.append(this.pre(formatTsv(projected)))
      return
    }
    if (result.columns.length === 0) {
      const empty = document.createElement('div')
      empty.className = 'dsb-empty'
      empty.textContent = this.copy.dictionary.emptyResult
      this.body.append(empty)
      return
    }
    this.body.append(this.grid(result, projected.rows))
    if (projected.rows.length === 0) {
      const empty = document.createElement('div')
      empty.className = 'dsb-empty'
      empty.textContent = this.copy.dictionary.noRows
      this.body.append(empty)
    }
  }

  /** The result as the reader currently sees it: view applied, pinned-first order, hidden columns dropped. */
  private projected(result: ResultSet): ResultSet {
    const state = this.view.current
    const rows = applyView(result.rows, state)
    const widest = result.rows.reduce((width, row) => Math.max(width, row.length), result.columns.length)
    const keep = this.visibleColumns(widest)
    const columns = keep.map(index => result.columns[index] ?? 'column_' + String(index + 1))
    const reordered = keep.some((colIndex, pos) => colIndex !== pos) || keep.length !== result.columns.length
    return {
      ...result,
      columns,
      rows: !reordered ? rows : rows.map(row => keep.map(index => row[index] ?? { text: '', isNull: true })),
    }
  }

  /** Build the grid view, using row virtualization for large result sets. */
  private grid(result: ResultSet, shownRows: readonly (readonly ResultCell[])[]): HTMLElement {
    const grid = document.createElement('div')
    grid.className = 'dsb-grid'
    grid.setAttribute('role', 'grid')
    const widest = result.rows.reduce((width, row) => Math.max(width, row.length), result.columns.length)
    const visible = this.visibleColumns(widest)
    this.currentRows = shownRows
    this.currentVisibleCols = visible

    // Compute sticky left offsets for pinned columns.
    const pinnedLeft = new Map<number, number>()
    let leftOffset = ROWNO_WIDTH
    for (const colIndex of visible) {
      if (!this.view.isPinned(colIndex)) continue
      pinnedLeft.set(colIndex, leftOffset)
      leftOffset += this.widthFor(result, colIndex, result.columns[colIndex] ?? '?')
    }

    const head = document.createElement('div')
    head.className = 'dsb-grid-head'
    head.setAttribute('role', 'row')
    const corner = document.createElement('div')
    corner.className = 'dsb-rowno dsb-corner'
    head.append(corner)
    for (const index of visible) {
      const name = result.columns[index] ?? '?'
      head.append(buildHeaderCell(name, index, this.metaFor(name), this.headerDeps(index, result, name, pinnedLeft.get(index))))
    }
    grid.append(head)

    const rowsHost = document.createElement('div')
    rowsHost.className = 'dsb-grid-rows'
    grid.append(rowsHost)

    if (shownRows.length > VIRTUAL_THRESHOLD) {
      this.mountVirtualRows(rowsHost, result, shownRows, visible, pinnedLeft)
    } else {
      const fragment = document.createDocumentFragment()
      shownRows.forEach((row, rowIndex) => {
        fragment.append(this.buildRowElement(row, rowIndex, result, visible, pinnedLeft))
      })
      rowsHost.append(fragment)
    }

    return grid
  }

  /** Render only the visible slice of rows + top/bottom spacers on scroll. */
  private mountVirtualRows(
    rowsHost: HTMLElement,
    result: ResultSet,
    shownRows: readonly (readonly ResultCell[])[],
    visible: readonly number[],
    pinnedLeft: ReadonlyMap<number, number>,
  ): void {
    const total = shownRows.length
    const topSpacer = document.createElement('div')
    topSpacer.className = 'dsb-virt-spacer'
    const windowHost = document.createElement('div')
    const bottomSpacer = document.createElement('div')
    bottomSpacer.className = 'dsb-virt-spacer'
    rowsHost.append(topSpacer, windowHost, bottomSpacer)

    let lastStart = -1
    let lastEnd = -1
    let rafId: number | null = null

    const renderWindow = (): void => {
      rafId = null
      const viewportHeight = this.body.clientHeight > 0 ? this.body.clientHeight : 480
      const scrollTop = Math.max(0, this.body.scrollTop)
      const start = Math.max(0, Math.floor(scrollTop / VIRTUAL_ROW_HEIGHT) - VIRTUAL_OVERSCAN)
      const visibleCount = Math.ceil(viewportHeight / VIRTUAL_ROW_HEIGHT) + VIRTUAL_OVERSCAN * 2
      const end = Math.min(total, start + visibleCount)
      if (start === lastStart && end === lastEnd) return
      lastStart = start
      lastEnd = end

      topSpacer.style.height = String(start * VIRTUAL_ROW_HEIGHT) + 'px'
      bottomSpacer.style.height = String((total - end) * VIRTUAL_ROW_HEIGHT) + 'px'
      const fragment = document.createDocumentFragment()
      for (let rowIndex = start; rowIndex < end; rowIndex += 1) {
        const row = shownRows[rowIndex]
        if (row !== undefined) {
          fragment.append(this.buildRowElement(row, rowIndex, result, visible, pinnedLeft))
        }
      }
      windowHost.replaceChildren(fragment)
      this.paintSelection()
    }

    const onScroll = (): void => {
      if (rafId !== null) return
      rafId = window.requestAnimationFrame(renderWindow)
    }

    renderWindow()
    this.body.addEventListener('scroll', onScroll, { passive: true })
    this.virtualScrollCleanup = () => {
      this.body.removeEventListener('scroll', onScroll)
      if (rafId !== null) window.cancelAnimationFrame(rafId)
    }
  }

  /** Build one grid body row element. */
  private buildRowElement(
    row: readonly ResultCell[],
    rowIndex: number,
    result: ResultSet,
    visible: readonly number[],
    pinnedLeft: ReadonlyMap<number, number>,
  ): HTMLElement {
    const element = document.createElement('div')
    element.className = 'dsb-grid-row'
    element.dataset.row = String(rowIndex)
    element.setAttribute('role', 'row')

    const number = document.createElement('div')
    number.className = 'dsb-rowno'
    number.textContent = String(rowIndex + 1)
    number.title = this.copy.dictionary.recordView
    number.addEventListener('click', () => {
      if (visible.length === 0) return
      this.setSelection({ anchorRow: rowIndex, anchorCol: 0, endRow: rowIndex, endCol: visible.length - 1 })
    })
    number.addEventListener('dblclick', () => {
      this.openRecordView(rowIndex)
    })
    element.append(number)

    visible.forEach((originalIndex, position) => {
      const name = result.columns[originalIndex] ?? '?'
      const cell = this.cell(row[position], result, originalIndex, name, rowIndex, position, pinnedLeft.get(originalIndex))
      cell.style.width = String(this.widthFor(result, originalIndex, name)) + 'px'
      cell.style.minWidth = cell.style.width
      cell.style.maxWidth = cell.style.width
      element.append(cell)
    })
    return element
  }

  /** One body cell with selection, quick-search highlight, double-click inspector, and right-click context menu. */
  private cell(
    value: ResultCell | undefined,
    result: ResultSet,
    originalIndex: number,
    name: string,
    rowIndex: number,
    colPosition: number,
    stickyLeft: number | undefined,
  ): HTMLElement {
    const td = document.createElement('div')
    td.className = 'dsb-cell'
    td.dataset.column = String(originalIndex)
    td.dataset.row = String(rowIndex)
    td.dataset.colPos = String(colPosition)
    td.setAttribute('role', 'gridcell')
    if (stickyLeft !== undefined) {
      td.dataset.pinned = 'true'
      td.style.left = String(stickyLeft) + 'px'
    }

    const text = value === undefined ? '' : value.text
    const isNull = value === undefined || value.isNull
    const searchNeedle = (this.view.current.quickSearch ?? '').trim()

    if (isNull) {
      td.classList.add('dsb-null')
      this.setHighlightedText(td, 'NULL', searchNeedle)
    } else {
      const displayed = this.cellDisplay(originalIndex, text)
      this.setHighlightedText(td, displayed, searchNeedle)
      if (text.length > 0) td.title = displayed === text ? text : `${displayed} (${this.dateFormatter.resolvedOptions().timeZone}) · ${text}`
    }
    if (!this.view.current.dates.includes(originalIndex) && this.numericColumn(result, originalIndex, this.metaFor(name))) {
      td.dataset.align = 'right'
    }

    td.addEventListener('pointerdown', event => {
      if (event.button !== 0) return
      if (event.shiftKey && this.selection !== null) {
        this.setSelection({
          anchorRow: this.selection.anchorRow,
          anchorCol: this.selection.anchorCol,
          endRow: rowIndex,
          endCol: colPosition,
        })
      } else {
        this.draggingSelection = true
        this.setSelection({ anchorRow: rowIndex, anchorCol: colPosition, endRow: rowIndex, endCol: colPosition })
      }
    })
    td.addEventListener('pointerenter', () => {
      if (!this.draggingSelection || this.selection === null) return
      this.setSelection({
        anchorRow: this.selection.anchorRow,
        anchorCol: this.selection.anchorCol,
        endRow: rowIndex,
        endCol: colPosition,
      })
    })
    td.addEventListener('dblclick', () => {
      this.openCell(td, name, isNull ? 'NULL' : text, isNull)
    })
    td.addEventListener('contextmenu', event => {
      event.preventDefault()
      this.setSelection({ anchorRow: rowIndex, anchorCol: colPosition, endRow: rowIndex, endCol: colPosition })
      this.openCellContextMenu(td, result, originalIndex, name, value, rowIndex)
    })
    return td
  }

  /** Render cell text, wrapping quick-search matches in <mark>. */
  private setHighlightedText(container: HTMLElement, text: string, needle: string): void {
    if (needle.length === 0) {
      container.textContent = text
      return
    }
    const lowerText = text.toLowerCase()
    const lowerNeedle = needle.toLowerCase()
    let cursor = 0
    let match = lowerText.indexOf(lowerNeedle, cursor)
    if (match < 0) {
      container.textContent = text
      return
    }
    const fragment = document.createDocumentFragment()
    while (match >= 0) {
      if (match > cursor) fragment.append(document.createTextNode(text.slice(cursor, match)))
      const mark = document.createElement('mark')
      mark.className = 'dsb-mark'
      mark.textContent = text.slice(match, match + needle.length)
      fragment.append(mark)
      cursor = match + needle.length
      match = lowerText.indexOf(lowerNeedle, cursor)
    }
    if (cursor < text.length) fragment.append(document.createTextNode(text.slice(cursor)))
    container.append(fragment)
  }

  private cellDisplay(index: number, text: string): string {
    return this.view.current.dates.includes(index) ? displayTimestamp(text, this.dateFormatter) : text
  }

  /** Update active cell range selection and paint highlights + bottom stats bar. */
  private setSelection(range: CellRange | null): void {
    this.selection = range
    this.paintSelection()
    this.updateStatsBar()
  }

  /** Sync data-selected attribute onto rendered cells in the active range. */
  private paintSelection(): void {
    const cells = this.body.querySelectorAll<HTMLElement>('.dsb-cell')
    if (this.selection === null) {
      for (const cell of cells) delete cell.dataset.selected
      return
    }
    const { r1, r2, c1, c2 } = rangeBounds(this.selection)
    for (const cell of cells) {
      const row = Number(cell.dataset.row)
      const col = Number(cell.dataset.colPos)
      if (row >= r1 && row <= r2 && col >= c1 && col <= c2) cell.dataset.selected = 'true'
      else delete cell.dataset.selected
    }
  }

  /** Collect cells inside the current selection range. */
  private selectedCells(): (ResultCell | undefined)[] {
    if (this.selection === null) return []
    const { r1, r2, c1, c2 } = rangeBounds(this.selection)
    const cells: (ResultCell | undefined)[] = []
    for (let r = r1; r <= r2; r += 1) {
      const row = this.currentRows[r]
      if (row === undefined) continue
      for (let c = c1; c <= c2; c += 1) {
        cells.push(row[c])
      }
    }
    return cells
  }

  /** Format the active rectangular selection as TSV for Cmd/Ctrl+C. */
  private selectedRangeTsv(): string {
    if (this.selection === null) return ''
    const { r1, r2, c1, c2 } = rangeBounds(this.selection)
    const lines: string[] = []
    for (let r = r1; r <= r2; r += 1) {
      const row = this.currentRows[r]
      if (row === undefined) continue
      const cols: string[] = []
      for (let c = c1; c <= c2; c += 1) {
        const cell = row[c]
        cols.push(cell === undefined || cell.isNull ? 'NULL' : cell.text.replace(/\t/g, ' '))
      }
      lines.push(cols.join('\t'))
    }
    return lines.join('\n')
  }

  /** Render bottom aggregation bar for multi-cell (or numeric) selections. */
  private updateStatsBar(): void {
    if (this.selection === null || this.viewName !== 'table') {
      this.statsBar.hidden = true
      this.statsBar.replaceChildren()
      return
    }
    const cells = this.selectedCells()
    const stats = computeSelectionStats(cells)
    if (stats.count <= 1 && stats.numericCount === 0) {
      this.statsBar.hidden = true
      this.statsBar.replaceChildren()
      return
    }
    const d = this.copy.dictionary
    const items: string[] = [
      `${d.statsCount}: ${String(stats.count)}`,
      `${d.statsNonNull}: ${String(stats.nonNullCount)}`,
    ]
    if (stats.sum !== null && stats.avg !== null && stats.min !== null && stats.max !== null) {
      items.push(`${d.statsSum}: ${formatStatNumber(stats.sum)}`)
      items.push(`${d.statsAvg}: ${formatStatNumber(stats.avg)}`)
      items.push(`${d.statsMin}: ${formatStatNumber(stats.min)}`)
      items.push(`${d.statsMax}: ${formatStatNumber(stats.max)}`)
    }
    this.statsBar.replaceChildren(...items.map(text => {
      const span = document.createElement('span')
      span.className = 'dsb-stat-item'
      span.textContent = text
      return span
    }))
    this.statsBar.hidden = false
  }

  /** Open right-click context menu for one cell. */
  private openCellContextMenu(
    anchor: HTMLElement,
    result: ResultSet,
    originalIndex: number,
    columnName: string,
    cell: ResultCell | undefined,
    rowIndex: number,
  ): void {
    const d = this.copy.dictionary
    const isNull = cell === undefined || cell.isNull
    const text = isNull ? '' : cell.text
    const numeric = this.numericColumn(result, originalIndex, this.metaFor(columnName))
    const style = identifierQuoteForEngine(this.tableTarget?.engine)
    const tableName = this.tableTarget?.tables[0] ?? 'table_name'

    const menu = document.createElement('div')
    menu.className = 'dsb-ctx-menu'

    const addItem = (label: string, run: () => void): void => {
      const btn = document.createElement('button')
      btn.type = 'button'
      btn.className = 'dsb-ctx-item'
      btn.textContent = label
      btn.addEventListener('click', () => {
        this.popover.close()
        run()
      })
      menu.append(btn)
    }

    const addSep = (): void => {
      const hr = document.createElement('div')
      hr.className = 'dsb-ctx-sep'
      menu.append(hr)
    }

    // DBX-style quick filter actions
    if (isNull) {
      addItem(d.filterIsNull, () => {
        this.view.upsertFilter({ index: originalIndex, operator: 'is_null' })
        this.renderBody()
      })
      addItem(d.filterIsNotNull, () => {
        this.view.upsertFilter({ index: originalIndex, operator: 'not_null' })
        this.renderBody()
      })
    } else {
      addItem(d.filterEqualCell, () => {
        this.view.upsertFilter({ index: originalIndex, operator: 'eq', value: text })
        this.renderBody()
      })
      addItem(d.filterNotEqualCell, () => {
        this.view.upsertFilter({ index: originalIndex, operator: 'neq', value: text })
        this.renderBody()
      })
      addItem(d.filterContainsCell, () => {
        this.view.upsertFilter({ index: originalIndex, operator: 'contains', value: text })
        this.renderBody()
      })
      addItem(d.filterNotContainsCell, () => {
        this.view.upsertFilter({ index: originalIndex, operator: 'not_contains', value: text })
        this.renderBody()
      })
      if (numeric || this.timestampColumns.has(originalIndex)) {
        addItem(d.filterGtCell, () => {
          this.view.upsertFilter({ index: originalIndex, operator: 'gt', value: text })
          this.renderBody()
        })
        addItem(d.filterLtCell, () => {
          this.view.upsertFilter({ index: originalIndex, operator: 'lt', value: text })
          this.renderBody()
        })
      }
    }
    addItem(d.valueFilterAction, () => {
      const headerFunnel = this.body.querySelector<HTMLElement>(`.dsb-th[data-column="${String(originalIndex)}"] .dsb-th-filter`)
      this.openValueFilterPopover(originalIndex, headerFunnel ?? anchor)
    })
    if (this.view.isFiltered(originalIndex)) {
      addItem(d.clearColumnFilter, () => {
        this.view.removeColumnFilters(originalIndex)
        this.renderBody()
      })
    }

    addSep()

    // Copy actions
    addItem(d.copyCell, () => { void this.copyTextValue(isNull ? 'NULL' : text) })
    addItem(d.copySqlLiteral, () => { void this.copyTextValue(sqlLiteral(text, isNull, numeric)) })
    addItem(d.copyColumnIn, () => {
      const colPos = this.currentVisibleCols.indexOf(originalIndex)
      const colCells = this.currentRows.map(row => (colPos >= 0 ? row[colPos] : undefined))
      void this.copyTextValue(formatColumnInList(colCells, numeric))
    })
    addItem(d.copyRowJson, () => {
      const row = this.currentRows[rowIndex] ?? []
      const cols = this.currentVisibleCols.map(index => result.columns[index] ?? 'column_' + String(index + 1))
      void this.copyTextValue(formatRowJson(cols, row))
    })
    addItem(d.copyRowInsert, () => {
      const row = this.currentRows[rowIndex] ?? []
      const cols = this.currentVisibleCols.map(index => result.columns[index] ?? 'column_' + String(index + 1))
      void this.copyTextValue(formatRowInsert(cols, row, tableName, style))
    })

    addSep()

    // Inspection actions
    addItem(d.inspectCell, () => { this.openCell(anchor, columnName, isNull ? 'NULL' : text, isNull) })
    addItem(d.recordView, () => { this.openRecordView(rowIndex) })

    this.popover.open(menu, anchor, { className: 'dsb-pop-ctx' })
  }

  /** Open the Vertical Record View modal dialog for a displayed row. */
  private openRecordView(rowIndex: number): void {
    const result = this.result
    if (result === null || this.currentRows.length === 0) return
    this.recordRowIndex = Math.min(Math.max(0, rowIndex), this.currentRows.length - 1)
    this.recordFieldFilter = ''
    this.renderRecordDialog(result)
    if (!this.recordDialog.open && typeof this.recordDialog.showModal === 'function') {
      this.recordDialog.showModal()
    }
  }

  /** Render contents of the Vertical Record View dialog. */
  private renderRecordDialog(result: ResultSet): void {
    const d = this.copy.dictionary
    const total = this.currentRows.length
    const row = this.currentRows[this.recordRowIndex] ?? []
    const cols = this.currentVisibleCols

    const head = document.createElement('header')
    head.className = 'dsb-table-dialog-head'
    const title = document.createElement('strong')
    title.textContent = `${d.recordView} · ${fill(d.rowOfTotal, { current: String(this.recordRowIndex + 1), total: String(total) })}`

    const nav = document.createElement('div')
    nav.className = 'dsb-detail-actions'
    const prevBtn = document.createElement('button')
    prevBtn.type = 'button'
    prevBtn.className = 'dsb-action'
    prevBtn.textContent = d.prevRow
    prevBtn.disabled = this.recordRowIndex <= 0
    prevBtn.addEventListener('click', () => {
      this.recordRowIndex = Math.max(0, this.recordRowIndex - 1)
      this.renderRecordDialog(result)
    })
    const nextBtn = document.createElement('button')
    nextBtn.type = 'button'
    nextBtn.className = 'dsb-action'
    nextBtn.textContent = d.nextRow
    nextBtn.disabled = this.recordRowIndex >= total - 1
    nextBtn.addEventListener('click', () => {
      this.recordRowIndex = Math.min(total - 1, this.recordRowIndex + 1)
      this.renderRecordDialog(result)
    })
    const copyRowBtn = document.createElement('button')
    copyRowBtn.type = 'button'
    copyRowBtn.className = 'dsb-action'
    copyRowBtn.textContent = d.copyRowJson
    copyRowBtn.addEventListener('click', () => {
      const colNames = cols.map(index => result.columns[index] ?? 'column_' + String(index + 1))
      void this.copyTextValue(formatRowJson(colNames, row))
    })
    const closeBtn = document.createElement('button')
    closeBtn.type = 'button'
    closeBtn.className = 'dsb-action'
    closeBtn.textContent = d.close
    closeBtn.addEventListener('click', () => { this.recordDialog.close() })
    nav.append(prevBtn, nextBtn, copyRowBtn, closeBtn)
    head.append(title, nav)

    const bar = document.createElement('div')
    bar.className = 'dsb-table-dialog-bar'
    const search = document.createElement('input')
    search.type = 'search'
    search.className = 'dsb-input'
    search.placeholder = d.searchFields
    search.value = this.recordFieldFilter
    search.setAttribute('aria-label', d.searchFields)
    bar.append(search)

    const body = document.createElement('div')
    body.className = 'dsb-table-dialog-body'

    const renderTable = (): void => {
      const needle = this.recordFieldFilter.trim().toLowerCase()
      const table = document.createElement('table')
      const thead = document.createElement('thead')
      const trHead = document.createElement('tr')
      for (const label of [d.columnName, d.columnType, d.cellDetail, '']) {
        const th = document.createElement('th')
        th.scope = 'col'
        th.textContent = label
        trHead.append(th)
      }
      thead.append(trHead)
      const tbody = document.createElement('tbody')

      cols.forEach((origIndex, pos) => {
        const colName = result.columns[origIndex] ?? 'column_' + String(origIndex + 1)
        const meta = this.metaFor(colName)
        const cell = row[pos]
        const isNull = cell === undefined || cell.isNull
        const text = isNull ? 'NULL' : this.cellDisplay(origIndex, cell.text)
        if (needle.length > 0
          && !colName.toLowerCase().includes(needle)
          && !(meta?.comment ?? '').toLowerCase().includes(needle)
          && !text.toLowerCase().includes(needle)) {
          return
        }
        const tr = document.createElement('tr')
        const tdName = document.createElement('td')
        const code = document.createElement('code')
        code.textContent = colName
        tdName.append(code)
        if (meta?.comment) {
          const small = document.createElement('div')
          small.className = 'dsb-th-comment'
          small.textContent = meta.comment
          tdName.append(small)
        }
        const tdType = document.createElement('td')
        tdType.textContent = meta?.type ?? '—'
        const tdVal = document.createElement('td')
        tdVal.className = isNull ? 'dsb-null' : 'dsb-record-val'
        const formatted = isNull ? null : formatCellJson(cell.text, meta?.type)
        if (formatted !== null) tdVal.append(highlightCellJson(formatted, tdVal.ownerDocument))
        else tdVal.textContent = text
        const tdAct = document.createElement('td')
        const copyBtn = document.createElement('button')
        copyBtn.type = 'button'
        copyBtn.className = 'dsb-action dsb-copy-mini'
        copyBtn.textContent = d.copy
        copyBtn.addEventListener('click', () => { void this.copyTextValue(isNull ? 'NULL' : cell.text) })
        tdAct.append(copyBtn)
        tr.append(tdName, tdType, tdVal, tdAct)
        tbody.append(tr)
      })
      table.append(thead, tbody)
      body.replaceChildren(table)
    }

    search.addEventListener('input', () => {
      this.recordFieldFilter = search.value
      renderTable()
    })
    renderTable()

    this.recordDialog.replaceChildren(head, bar, body)
  }

  /** Column indexes the reader has not hidden, pinned columns first. */
  private visibleColumns(widest: number): number[] {
    const pinned: number[] = []
    const rest: number[] = []
    for (let index = 0; index < widest; index += 1) {
      if (this.view.isHidden(index)) continue
      if (this.view.isPinned(index)) pinned.push(index)
      else rest.push(index)
    }
    return [...pinned, ...rest]
  }

  /** Catalog entry for one result column, matched by name. */
  private metaFor(columnName: string): ColumnMeta | undefined {
    const needle = columnName.toLowerCase()
    return this.catalog.find(entry => entry.name.toLowerCase() === needle)
  }

  /** Callbacks and current state one header needs. */
  private headerDeps(index: number, result: ResultSet, name: string, stickyLeft: number | undefined): HeaderDeps {
    const state = this.view.current
    return {
      copy: this.copy.dictionary,
      infoLines: this.infoLines && this.catalog.length > 0,
      sortRank: this.view.sortRank(index),
      filtered: this.view.isFiltered(index),
      pinned: this.view.isPinned(index),
      stickyLeft,
      width: this.widthFor(result, index, name),
      dateToggle: this.timestampColumns.has(index) ? {
        active: state.dates.includes(index),
        zone: this.dateFormatter.resolvedOptions().timeZone,
        run: () => {
          this.view.toggleDate(index)
          this.widths.delete(index)
          this.renderBody()
          this.body.querySelector<HTMLElement>(`.dsb-th[data-column="${index}"] .dsb-date-toggle`)?.focus({ preventScroll: true })
        },
      } : undefined,
      onSortToggle: (column, multi) => {
        this.view.toggleSort(column, multi)
        this.renderBody()
      },
      onOpenValueFilter: (column, anchor) => { this.openValueFilterPopover(column, anchor) },
      onContextMenu: (column, anchor) => { this.openColumnContextMenu(column, anchor) },
      onResize: (column, width) => { this.resize(column, width, name) },
    }
  }

  /**
   * Width of one column: the reader's drag when there is one, otherwise a guess
   * from the header text and the widest of the first rows.
   */
  private widthFor(result: ResultSet, index: number, name: string): number {
    const known = this.widths.get(index)
    if (known !== undefined) return known
    const meta = this.infoLines ? this.metaFor(name) : undefined
    const width = fitColumnWidth({
      name,
      type: meta?.type ?? '',
      comment: meta?.comment ?? '',
      values: sampleValues(result, index).map(text => this.cellDisplay(index, text)),
    }, measure)
    const fitted = this.timestampColumns.has(index) ? Math.max(width, 136) : Math.max(width, 84)
    this.widths.set(index, fitted)
    return fitted
  }

  /** Apply a dragged width to a column without rebuilding the grid. */
  private resize(index: number, width: number, name: string): void {
    const result = this.result
    if (result === null) return
    const anchor = this.body.querySelector<HTMLElement>('.dsb-th[data-column="' + String(index) + '"]')
    if (anchor === null) return
    if (width <= 0) {
      this.widths.delete(index)
      applyWidth(anchor, index, this.widthFor(result, index, name))
      if (this.view.isPinned(index)) this.renderBody()
      return
    }
    this.widths.set(index, width)
    applyWidth(anchor, index, width)
    if (this.view.isPinned(index)) this.renderBody()
  }

  /** Whether every non-null cell in a column looks numeric, or the type says so. */
  private numericColumn(result: ResultSet, index: number, meta: ColumnMeta | undefined): boolean {
    if (meta !== undefined && isNumericType(meta.type)) return true
    return looksNumeric(result.rows.flatMap(row => {
      const cell = row[index]
      return cell === undefined || cell.isNull ? [] : [cell.text]
    }))
  }

  /** Open the DBX-style focused Local Value Filter popover for one column. */
  private openValueFilterPopover(index: number, anchor: HTMLElement): void {
    const result = this.result
    if (result === null) return
    const name = result.columns[index] ?? ''
    const existing = this.view.valueFilters().find(filter => filter.index === index)
    const distinct = collectCrossFilteredDistinctValues(result.rows, this.view.current, index)
    const handle = buildColumnValueFilterPopover({
      columnName: name,
      distinct,
      activeValues: existing?.values,
      copy: this.copy.dictionary,
      onApply: values => {
        this.view.setColumnValueFilter(index, values)
        this.popover.close()
        this.renderBody()
      },
      onClear: () => {
        this.view.removeColumnValueFilter(index)
        this.popover.close()
        this.renderBody()
      },
      onCancel: () => { this.popover.close() },
    })
    this.popover.open(handle.element, anchor, { className: 'dsb-pop-vf' })
    handle.focusInput()
  }

  /** Open the DBX-style vertical column context menu on header right-click. */
  private openColumnContextMenu(index: number, anchor: HTMLElement): void {
    const result = this.result
    if (result === null) return
    const name = result.columns[index] ?? ''
    const numeric = this.numericColumn(result, index, this.metaFor(name))
    const menu = buildColumnContextMenu({
      columnName: name,
      meta: this.metaFor(name),
      sortRank: this.view.sortRank(index),
      filtered: this.view.isFiltered(index),
      pinned: this.view.isPinned(index),
      hasHiddenColumns: this.view.current.hidden.length > 0,
      copy: this.copy.dictionary,
      handlers: {
        onSort: (direction: SortDirection | null) => {
          this.view.setSort(index, direction)
          this.renderBody()
        },
        onOpenValueFilter: () => {
          const funnel = anchor.querySelector<HTMLElement>('.dsb-th-filter') ?? anchor
          this.openValueFilterPopover(index, funnel)
        },
        onOpenConditionFilter: () => {
          const filterBtn = this.filterChips.querySelector<HTMLElement>('.dsb-filter-btn') ?? anchor
          this.openFilterBuilderPopover(result, filterBtn, index)
        },
        onClearColumnFilter: () => {
          this.view.removeColumnFilters(index)
          this.renderBody()
        },
        onPinToggle: () => {
          this.view.togglePin(index)
          this.renderBody()
        },
        onHide: () => {
          this.view.hide(index)
          this.renderBody()
        },
        onShowAll: () => {
          this.view.showAll()
          this.renderBody()
        },
        onCopyName: () => {
          this.popover.close()
          void this.copyTextValue(name)
        },
        onCopyComment: () => {
          this.popover.close()
          void this.copyTextValue(this.metaFor(name)?.comment ?? '')
        },
        onCopyValues: () => {
          this.popover.close()
          void this.copyTextValue(this.columnValues(name, index))
        },
        onCopyInList: () => {
          this.popover.close()
          const cells = applyView(result.rows, this.view.current).map(row => row[index])
          void this.copyTextValue(formatColumnInList(cells, numeric))
        },
      },
    })
    this.popover.open(menu, anchor, { className: 'dsb-pop-ctx' })
  }

  /** One column's values, one per line, in the order the reader sees them. */
  private columnValues(name: string, index: number): string {
    const result = this.result
    if (result === null) return ''
    const shown = this.projected(result)
    const position = shown.columns.indexOf(name)
    const rows = position < 0 ? result.rows : shown.rows
    const at = position < 0 ? index : position
    return rows
      .map(row => {
        const cell: ResultCell | undefined = row[at]
        if (cell === undefined || cell.isNull) return 'NULL'
        return cell.text
      })
      .join('\n')
  }

  /** Show one cell's full value. */
  private openCell(anchor: HTMLElement, column: string, text: string, isNull: boolean): void {
    const d = this.copy.dictionary
    const formatted = isNull ? null : formatCellJson(text, this.metaFor(column)?.type)
    const pane = document.createElement('div')
    pane.className = 'dsb-detail'
    const header = document.createElement('header')
    const title = document.createElement('span')
    title.textContent = d.cellDetail + ' · ' + column
    const actions = document.createElement('span')
    actions.className = 'dsb-detail-actions'
    const copy = document.createElement('button')
    copy.type = 'button'
    copy.className = 'dsb-action'
    copy.textContent = d.copy
    copy.addEventListener('click', () => { void this.copyTextValue(isNull ? 'NULL' : text) })
    const close = document.createElement('button')
    close.type = 'button'
    close.className = 'dsb-action'
    close.textContent = d.close
    close.addEventListener('click', () => { this.popover.close() })
    actions.append(copy, close)
    header.append(title, actions)
    const value = document.createElement('div')
    value.className = 'dsb-detail-value'
    if (isNull) value.dataset.null = 'true'
    if (formatted === null) value.textContent = isNull ? 'NULL' : text
    else value.append(highlightCellJson(formatted, value.ownerDocument))
    if (formatted !== null) {
      const toggle = document.createElement('button')
      toggle.type = 'button'
      toggle.className = 'dsb-action'
      toggle.textContent = d.cellJsonFormatted
      toggle.setAttribute('aria-pressed', 'true')
      toggle.addEventListener('click', () => {
        const showFormatted = toggle.getAttribute('aria-pressed') !== 'true'
        toggle.setAttribute('aria-pressed', String(showFormatted))
        if (showFormatted) value.replaceChildren(highlightCellJson(formatted, value.ownerDocument))
        else value.textContent = text
        value.scrollTop = 0
        this.popover.reposition(anchor)
      })
      actions.prepend(toggle)
    }
    pane.append(header, value)
    this.popover.open(pane, anchor, { className: 'dsb-pop-detail' })
  }

  /** A scrollable text pane. */
  private pre(text: string): HTMLElement {
    const pre = document.createElement('pre')
    pre.className = 'dsb-pre'
    pre.textContent = text
    return pre
  }

  /** Write one string to the clipboard and flash the copied state. */
  private async copyTextValue(text: string): Promise<void> {
    this.clearCopy()
    const revision = this.copyRevision
    const copied = await copyText(text)
    if (revision !== this.copyRevision) return
    this.copyState = copied ? 'copied' : 'failed'
    this.renderHead()
    this.copyTimer = window.setTimeout(() => {
      this.clearCopy()
      this.renderHead()
    }, 1800)
  }

  /** Copy what the reader sees in the selected format. */
  private async copyCurrent(format: CopyFormat): Promise<void> {
    const result = this.result
    if (result === null) return
    const shown = this.projected(result)
    const text = format === 'json'
      ? formatJson(shown)
      : format === 'markdown'
        ? formatMarkdown(shown)
        : format === 'values'
          ? formatValues(shown)
          : formatTsv(shown)
    await this.copyTextValue(text)
  }

  /** Export the current projected view as a downloadable file. */
  private exportCurrent(format: ExportFormat): void {
    const result = this.result
    if (result === null) return
    const shown = this.projected(result)
    const tableName = this.tableTarget?.tables[0] ?? 'query_result'
    const baseName = tableName.replace(/[^a-zA-Z0-9._-]+/g, '_')
    const style = identifierQuoteForEngine(this.tableTarget?.engine)
    if (format === 'csv') {
      downloadTextFile(`${baseName}.csv`, formatCsv(shown, true), 'text/csv;charset=utf-8')
    } else if (format === 'json') {
      downloadTextFile(`${baseName}.json`, formatJson(shown), 'application/json;charset=utf-8')
    } else {
      downloadTextFile(`${baseName}.sql`, formatInsert(shown, tableName, style), 'text/sql;charset=utf-8')
    }
  }
}

/**
 * Non-null texts from the start of one column, as much as a width decision needs.
 * @param result - the result set.
 * @param index - column index.
 * @returns the sampled texts.
 */
function sampleValues(result: ResultSet, index: number): string[] {
  const values: string[] = []
  for (let row = 0; row < Math.min(result.rows.length, SAMPLE_ROWS); row += 1) {
    const cell = result.rows[row]?.[index]
    if (cell === undefined || cell.isNull) continue
    values.push(cell.text)
  }
  return values
}

/** A note that leads its line. */
function strong(text: string): HTMLElement {
  const element = document.createElement('strong')
  element.textContent = text
  return element
}

/** A note that follows one. */
function plain(text: string): HTMLElement {
  const element = document.createElement('span')
  element.textContent = text
  return element
}

/** Clipboard write with a legacy fallback for non-secure contexts. */
async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    const area = document.createElement('textarea')
    area.value = text
    area.style.position = 'fixed'
    area.style.opacity = '0'
    document.body.append(area)
    area.select()
    try {
      return document.execCommand('copy')
    } catch {
      return false
    } finally {
      area.remove()
    }
  }
}
