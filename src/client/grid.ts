/**
 * Result presentation for one run: a grid with annotated headers, a cell
 * inspector, a JSON view, and a text view, plus copy formats.
 *
 * The grid is built from divs with explicit column widths rather than a table.
 * A table decides its own column widths, which is what makes a wide result
 * stretch every column instead of scrolling; DBX draws its grid the same way,
 * one row of cells at a time, and the widths stay where the reader put them.
 *
 * Only the parsed {@link ResultSet} reaches this module; nothing here knows that
 * rows travelled as Markdown. Catalog entries arrive separately and are matched
 * by column name, because the transport carries values only.
 *
 * Every reader change (order, filter, hidden columns, widths) lives in this
 * panel: the result itself is never rewritten.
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
import type { ResultCell, ResultSet } from '../domain/result-set.js'
import { formatJson, formatMarkdown, formatTsv, formatValues } from './format.js'
import { applyWidth, buildColumnMenu, buildHeaderCell } from './grid-header.js'
import type { HeaderDeps } from './grid-header.js'
import { applyView, GridView } from './grid-view.js'
import type { SortDirection } from './grid-view.js'
import { fill, type CopyKey } from './i18n.js'
import { displayTimestamp, isTimestampColumn, timestampFormatter } from './timestamp.js'
import { Popover } from './popover.js'

/** View the panel currently shows. */
export type ResultView = 'table' | 'json' | 'text'

/** Copy formats offered by the panel. */
export type CopyFormat = 'tsv' | 'json' | 'markdown' | 'values'

/** Labels the panel needs from the card. */
export interface GridCopy {
  readonly dictionary: Record<CopyKey, string>
}

/** Font the grid cells use, mirrored for measuring. */
const CELL_FONT = '12px ui-monospace, SFMono-Regular, Menlo, monospace'

/** Rows sampled when sizing a column. */
const SAMPLE_ROWS = 40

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
}

/** The result panel under one SQL card. */
export class ResultPanel {
  /** Root element the card appends. */
  readonly element: HTMLElement
  private readonly body: HTMLElement
  private readonly head: Root
  private readonly notice: HTMLElement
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
  private selected: HTMLElement | null = null

  /** @param copy - active dictionary. */
  constructor(private readonly copy: GridCopy) {
    this.element = document.createElement('div')
    this.element.className = 'dsb-result'
    this.element.hidden = true
    const controls = document.createElement('div')
    this.head = createRoot(controls)
    this.body = document.createElement('div')
    this.body.className = 'dsb-scroll'
    this.notice = document.createElement('div')
    this.notice.className = 'dsb-notice'
    this.notice.hidden = true

    this.element.append(controls, this.body, this.notice)
  }

  /** Show a successful result. */
  show(result: ResultSet, target?: TableTarget): void {
    this.tableTarget = target
    this.result = result
    this.timestampColumns = new Set(result.columns.flatMap((name, index) =>
      isTimestampColumn(name, result.rows.map(row => row[index])) ? [index] : []))
    this.view.reset()
    this.widths.clear()
    this.selected = null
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
    // Entries exist and the reader can see them: no explanation needed. Nothing
    // resolved while the catalog answered with errors: say which table failed,
    // because a table the connection cannot see and a broken lookup look alike.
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
    this.clearColumnMeta()
    this.setState(state)
    this.popover.close()
    this.body.replaceChildren()
    this.notice.hidden = false
    this.notice.dataset.tone = state === 'error' ? 'error' : 'info'
    const strong = document.createElement('strong')
    strong.textContent = detail.length === 0 ? headline : headline + ': '
    if (detail.length === 0) {
      this.notice.replaceChildren(strong)
      return
    }
    const text = document.createElement('span')
    text.textContent = detail
    if (hint.length === 0) {
      this.notice.replaceChildren(strong, text)
      return
    }
    this.notice.replaceChildren(strong, text, plain(hint))
  }

  /** Replace stale data and actions while this run is in flight. */
  showBusy(): void {
    this.result = null
    this.clearColumnMeta()
    this.popover.close()
    this.body.replaceChildren()
    this.body.scrollTo(0, 0)
    this.notice.hidden = true
    this.setState('busy')
  }

  /** Remove the open popover and detach the element. */
  dispose(): void {
    this.clearCopy()
    this.popover.dispose()
    this.head.unmount()
    this.element.remove()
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
      hasCatalog: this.catalog.length > 0, canReset: this.view.isActive, copyState: this.copyState,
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
        this.widths.clear()
        this.renderBody()
      },
      onCopy: format => { void this.copyCurrent(format) },
    }))
  }

  /**
   * Report everything that limits this result, in one place: the row ceiling,
   * rows the transport could not keep square, cells it cut, server messages, the
   * catalog, and what the reader changed about the view.
   * @param result - the result just shown.
   */
  private renderNotices(result: ResultSet): void {
    const d = this.copy.dictionary
    const notes: HTMLElement[] = []
    if (result.truncated) notes.push(strong(d.truncated))
    if (result.ragged) notes.push(plain(d.raggedRows))
    if (result.truncatedCells > 0) notes.push(plain(fill(d.truncatedCells, { count: String(result.truncatedCells) })))
    if (this.catalogNotice.length > 0) notes.push(plain(this.catalogNotice))
    if (result.messages.length > 0) notes.push(plain(d.serverMessages + ': ' + result.messages.join(' · ')))
    const state = this.view.current
    if (state.filter !== null) {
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
  private renderBody(): void {
    this.popover.close()
    this.selected = null
    this.body.replaceChildren()
    this.renderHead()
    const result = this.result
    if (result === null) return
    this.renderNotices(result)
    if (this.viewName === 'json') {
      this.body.append(this.pre(formatJson(this.projected(result))))
      return
    }
    if (this.viewName === 'text') {
      this.body.append(this.pre(formatTsv(this.projected(result))))
      return
    }
    if (result.columns.length === 0) {
      const empty = document.createElement('div')
      empty.className = 'dsb-empty'
      empty.textContent = this.copy.dictionary.emptyResult
      this.body.append(empty)
      return
    }
    this.body.append(this.grid(result))
    if (result.rows.length === 0) {
      const empty = document.createElement('div')
      empty.className = 'dsb-empty'
      empty.textContent = this.copy.dictionary.noRows
      this.body.append(empty)
    }
  }

  /** The result as the reader currently sees it: view applied, hidden columns dropped. */
  private projected(result: ResultSet): ResultSet {
    const state = this.view.current
    const rows = applyView(result.rows, state)
    const keep: number[] = []
    const columns: string[] = []
    for (let index = 0; index < result.columns.length; index += 1) {
      if (state.hidden.includes(index)) continue
      keep.push(index)
      columns.push(result.columns[index] ?? '')
    }
    return {
      ...result,
      columns,
      rows: state.hidden.length === 0 ? rows : rows.map(row => keep.map(index => row[index] ?? { text: '', isNull: true })),
    }
  }

  /** Build the grid view. */
  private grid(result: ResultSet): HTMLElement {
    const grid = document.createElement('div')
    grid.className = 'dsb-grid'
    grid.setAttribute('role', 'grid')
    // A cell holding an unescaped '|' arrives as an extra cell, and the wire has
    // no way to say which cell owned the pipe, so the row is kept whole and the
    // grid widens rather than dropping values.
    const widest = result.rows.reduce((width, row) => Math.max(width, row.length), result.columns.length)
    const visible = this.visibleColumns(widest)
    const shown = this.projected(result)

    const head = document.createElement('div')
    head.className = 'dsb-grid-head'
    head.setAttribute('role', 'row')
    const corner = document.createElement('div')
    corner.className = 'dsb-rowno dsb-corner'
    head.append(corner)
    for (const index of visible) {
      const name = result.columns[index] ?? '?'
      head.append(buildHeaderCell(name, index, this.metaFor(name), this.headerDeps(index, result, name)))
    }
    grid.append(head)

    shown.rows.forEach((row, rowIndex) => {
      const element = document.createElement('div')
      element.className = 'dsb-grid-row'
      element.setAttribute('role', 'row')
      const number = document.createElement('div')
      number.className = 'dsb-rowno'
      number.textContent = String(rowIndex + 1)
      element.append(number)
      visible.forEach((originalIndex, position) => {
        const name = result.columns[originalIndex] ?? '?'
        const cell = this.cell(row[position], result, originalIndex, name)
        // The header and its cells must agree on the width, or every column
        // drifts out of alignment under a scrolling body.
        cell.style.width = String(this.widthFor(result, originalIndex, name)) + 'px'
        cell.style.minWidth = cell.style.width
        cell.style.maxWidth = cell.style.width
        element.append(cell)
      })
      grid.append(element)
    })
    return grid
  }

  /** One body cell. */
  private cell(value: ResultCell | undefined, result: ResultSet, index: number, name: string): HTMLElement {
    const td = document.createElement('div')
    td.className = 'dsb-cell'
    td.dataset.column = String(index)
    td.setAttribute('role', 'gridcell')
    const text = value === undefined ? '' : value.text
    if (value === undefined || value.isNull) {
      td.classList.add('dsb-null')
      td.textContent = 'NULL'
    } else {
      const displayed = this.cellDisplay(index, text)
      td.textContent = displayed
      if (text.length > 0) td.title = displayed === text ? text : `${displayed} (${this.dateFormatter.resolvedOptions().timeZone}) · ${text}`
    }
    if (!this.view.current.dates.includes(index) && this.numericColumn(result, index, this.metaFor(name))) td.dataset.align = 'right'
    td.addEventListener('click', () => { this.select(td) })
    td.addEventListener('dblclick', () => {
      this.openCell(td, name, value === undefined || value.isNull ? 'NULL' : text, value === undefined || value.isNull)
    })
    return td
  }

  private cellDisplay(index: number, text: string): string {
    return this.view.current.dates.includes(index) ? displayTimestamp(text, this.dateFormatter) : text
  }

  /** Mark one cell as selected, clearing the previous one. */
  private select(cell: HTMLElement): void {
    if (this.selected === cell) return
    delete this.selected?.dataset.selected
    this.selected = cell
    cell.dataset.selected = 'true'
  }

  /** Column indexes the reader has not hidden, up to the widest row. */
  private visibleColumns(widest: number): number[] {
    const visible: number[] = []
    for (let index = 0; index < widest; index += 1) {
      if (!this.view.isHidden(index)) visible.push(index)
    }
    return visible
  }

  /** Catalog entry for one result column, matched by name. */
  private metaFor(columnName: string): ColumnMeta | undefined {
    const needle = columnName.toLowerCase()
    return this.catalog.find(entry => entry.name.toLowerCase() === needle)
  }

  /** Callbacks and current state one header needs. */
  private headerDeps(index: number, result: ResultSet, name: string): HeaderDeps {
    const state = this.view.current
    return {
      copy: this.copy.dictionary,
      infoLines: this.infoLines && this.catalog.length > 0,
      sort: state.sort,
      filtered: state.filter !== null && state.filter.index === index,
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
      onOpen: (column, anchor) => { this.openMenu(column, anchor) },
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
    const fitted = this.timestampColumns.has(index) ? Math.max(width, 136) : width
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
      // Double click: forget the drag and fit the content again.
      this.widths.delete(index)
      applyWidth(anchor, index, this.widthFor(result, index, name))
      return
    }
    this.widths.set(index, width)
    applyWidth(anchor, index, width)
  }

  /** Whether every non-null cell in a column looks numeric, or the type says so. */
  private numericColumn(result: ResultSet, index: number, meta: ColumnMeta | undefined): boolean {
    if (meta !== undefined && isNumericType(meta.type)) return true
    return looksNumeric(result.rows.flatMap(row => {
      const cell = row[index]
      return cell === undefined || cell.isNull ? [] : [cell.text]
    }))
  }

  /** Open the per-column menu. */
  private openMenu(index: number, anchor: HTMLElement): void {
    const result = this.result
    if (result === null) return
    const name = result.columns[index] ?? ''
    const state = this.view.current
    const active = state.filter !== null && state.filter.index === index
    const menu = buildColumnMenu(
      name,
      this.metaFor(name),
      state.sort,
      active,
      active ? state.filter?.text ?? '' : '',
      this.copy.dictionary,
      {
        onCopyName: () => { void this.copyTextValue(name) },
        onCopyValues: () => { void this.copyTextValue(this.columnValues(name, index)) },
        onCopyComment: () => { void this.copyTextValue(this.metaFor(name)?.comment ?? '') },
        onSort: (direction: SortDirection | null) => {
          this.view.setSort(index, direction)
          this.renderBody()
        },
        onFilter: (text: string | null) => {
          this.view.setFilter(index, text)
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
      },
    )
    this.popover.open(menu, anchor, { className: 'dsb-pop-menu' })
  }

  /** One column's values, one per line, in the order the reader sees them. */
  private columnValues(name: string, index: number): string {
    const result = this.result
    if (result === null) return ''
    const shown = this.projected(result)
    const position = shown.columns.indexOf(name)
    // A hidden column is still copyable: fall back to result order.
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

  /**
   * Show one cell's full value. A double click asks for this; a single click
   * only selects the cell, so reading a grid does not open a panel per click.
   */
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

/**
 * A note that leads its line.
 * @param text - already-localized text.
 * @returns the element.
 */
function strong(text: string): HTMLElement {
  const element = document.createElement('strong')
  element.textContent = text
  return element
}

/**
 * A note that follows one.
 * @param text - already-localized text.
 * @returns the element.
 */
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
