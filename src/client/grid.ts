/**
 * Result presentation for one run: a table with sticky, annotated headers and a
 * cell inspector, a JSON view, and a text view, plus copy formats.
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

import type { ColumnMeta } from '../domain/column-meta.js'
import type { ResultCell, ResultSet } from '../domain/result-set.js'
import { formatJson, formatMarkdown, formatTsv, formatValues } from './format.js'
import { buildColumnMenu, buildHeaderCell } from './grid-header.js'
import type { HeaderCellDeps } from './grid-header.js'
import { applyView, GridView } from './grid-view.js'
import type { SortDirection } from './grid-view.js'
import { fill, type CopyKey } from './i18n.js'
import { Popover } from './popover.js'

/** View the panel currently shows. */
export type ResultView = 'table' | 'json' | 'text'

/** Copy formats offered by the panel. */
export type CopyFormat = 'tsv' | 'json' | 'markdown' | 'values'

/** Labels the panel needs from the card. */
export interface GridCopy {
  readonly dictionary: Record<CopyKey, string>
}

/** Column types that are worth right-aligning. */
const NUMERIC_TYPE = /^(?:tiny|small|medium|big)?int|^decimal|^numeric|^float|^double|^real|^year/u

/** The result panel under one SQL card. */
export class ResultPanel {
  /** Root element the card appends. */
  readonly element: HTMLElement
  private readonly body: HTMLElement
  private readonly headline: HTMLElement
  private readonly meta: HTMLElement
  private readonly tabs: HTMLElement
  private readonly copyButton: HTMLButtonElement
  private readonly copySelect: HTMLSelectElement
  private readonly notice: HTMLElement
  private readonly infoButton: HTMLButtonElement
  private readonly resetButton: HTMLButtonElement
  private readonly view = new GridView()
  private readonly popover = new Popover()
  private readonly widths = new Map<number, number>()
  private result: ResultSet | null = null
  private catalog: readonly ColumnMeta[] = []
  private viewName: ResultView = 'table'
  private infoLines = true

  /**
   * @param copy - active dictionary.
   * @param onCopyState - reports the transient copied state back to the bar.
   */
  constructor(private readonly copy: GridCopy, private readonly onCopyState: (copied: boolean) => void) {
    const d = copy.dictionary
    this.element = document.createElement('div')
    this.element.className = 'dsb-result'
    this.element.hidden = true

    const head = document.createElement('div')
    head.className = 'dsb-head'
    this.headline = document.createElement('strong')
    this.meta = document.createElement('span')
    this.tabs = document.createElement('div')
    this.tabs.className = 'dsb-tabs'
    this.tabs.setAttribute('role', 'group')
    for (const [view, key] of [['table', 'table'], ['json', 'json'], ['text', 'raw']] as const) {
      const button = document.createElement('button')
      button.type = 'button'
      button.textContent = d[key]
      button.dataset.view = view
      button.setAttribute('aria-pressed', String(view === 'table'))
      button.addEventListener('click', () => {
        this.setView(view)
      })
      this.tabs.append(button)
    }
    const spacer = document.createElement('span')
    spacer.className = 'dsb-spacer'

    this.infoButton = document.createElement('button')
    this.infoButton.type = 'button'
    this.infoButton.className = 'dsb-action'
    this.infoButton.textContent = d.columnInfo
    this.infoButton.title = d.columnType + ' + ' + d.columnComment
    this.infoButton.setAttribute('aria-pressed', 'true')
    this.infoButton.hidden = true
    this.infoButton.addEventListener('click', () => {
      this.infoLines = !this.infoLines
      this.infoButton.setAttribute('aria-pressed', String(this.infoLines))
      this.renderBody()
    })

    this.resetButton = document.createElement('button')
    this.resetButton.type = 'button'
    this.resetButton.className = 'dsb-action'
    this.resetButton.textContent = d.resetView
    this.resetButton.hidden = true
    this.resetButton.addEventListener('click', () => {
      this.view.reset()
      this.widths.clear()
      this.renderBody()
    })

    this.copySelect = document.createElement('select')
    this.copySelect.className = 'dsb-select'
    this.copySelect.setAttribute('aria-label', d.copy)
    for (const [format, key] of [
      ['tsv', 'copyTsv'], ['json', 'copyJson'], ['markdown', 'copyMarkdown'], ['values', 'copyInsert'],
    ] as const) {
      const option = document.createElement('option')
      option.value = format
      option.textContent = d[key]
      this.copySelect.append(option)
    }
    this.copyButton = document.createElement('button')
    this.copyButton.type = 'button'
    this.copyButton.className = 'dsb-action'
    this.copyButton.textContent = d.copy
    this.copyButton.addEventListener('click', () => {
      void this.copyCurrent()
    })
    head.append(this.headline, this.meta, spacer, this.infoButton, this.resetButton, this.tabs, this.copySelect, this.copyButton)

    this.body = document.createElement('div')
    this.body.className = 'dsb-scroll'
    this.notice = document.createElement('div')
    this.notice.className = 'dsb-notice'
    this.notice.hidden = true

    this.element.append(head, this.body, this.notice)
  }

  /** Show a successful result. */
  show(result: ResultSet): void {
    this.result = result
    this.view.reset()
    this.widths.clear()
    this.element.hidden = false
    this.notice.hidden = true
    const d = this.copy.dictionary
    this.headline.textContent = result.columns.length === 0
      ? d.emptyResult
      : String(result.rowCount) + ' ' + d.rows
    const parts: string[] = []
    if (result.affectedRows !== null) parts.push(String(result.affectedRows) + ' ' + d.affected)
    parts.push(d.elapsed + ' ' + String(result.elapsedMs) + ' ms')
    this.meta.textContent = parts.join(' · ')
    this.element.dataset.state = 'ok'
    this.renderNotices(result)
    this.renderBody()
  }

  /**
   * Attach the catalog entries resolved for this result.
   * @param columns - entries matched to result columns by name.
   */
  setColumnMeta(columns: readonly ColumnMeta[]): void {
    this.catalog = columns
    this.infoButton.hidden = columns.length === 0
    if (this.viewName === 'table') this.renderBody()
  }

  /** Forget the catalog entries, for example when a run failed. */
  clearColumnMeta(): void {
    this.catalog = []
    this.infoButton.hidden = true
  }

  /**
   * Show a failure.
   * @param headline - localized sentence for the failure code.
   * @param detail - verbatim external text, or an empty string when the headline says it all.
   * @param hint - localized next step for a fixable error, or an empty string.
   */
  showFailure(headline: string, detail: string, hint = ''): void {
    this.result = null
    this.clearColumnMeta()
    this.element.hidden = false
    this.element.dataset.state = 'error'
    this.headline.textContent = this.copy.dictionary.error
    this.meta.textContent = ''
    this.body.replaceChildren()
    this.notice.hidden = false
    this.notice.dataset.tone = 'error'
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

  /** Show an in-flight run: keeps the previous body, swaps the headline. */
  showBusy(): void {
    this.element.hidden = false
    this.headline.textContent = this.copy.dictionary.running
    this.meta.textContent = ''
    this.notice.hidden = true
    this.element.dataset.state = 'busy'
  }

  /** Hide everything. */
  reset(): void {
    this.result = null
    this.element.hidden = true
    this.element.dataset.state = 'idle'
  }

  /** Remove the open popover and detach the element. */
  dispose(): void {
    this.popover.dispose()
    this.element.remove()
  }

  /**
   * Report everything that limits this result, in one place: the row ceiling,
   * rows the transport could not keep square, cells it cut, server messages, and
   * what the reader changed about the view.
   * @param result - the result just shown.
   */
  private renderNotices(result: ResultSet): void {
    const d = this.copy.dictionary
    const notes: HTMLElement[] = []
    if (result.truncated) notes.push(strong(d.truncated))
    if (result.ragged) notes.push(plain(d.raggedRows))
    if (result.truncatedCells > 0) notes.push(plain(fill(d.truncatedCells, { count: String(result.truncatedCells) })))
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

  /** Switch view without discarding the result. */
  private setView(view: ResultView): void {
    this.viewName = view
    for (const button of Array.from(this.tabs.querySelectorAll('button'))) {
      button.setAttribute('aria-pressed', String(button.dataset.view === view))
    }
    this.renderBody()
  }

  /** Draw the active view. */
  private renderBody(): void {
    this.popover.close()
    this.body.replaceChildren()
    this.resetButton.hidden = !this.view.isActive
    const result = this.result
    if (result === null) return
    const shown = this.projected(result)
    this.renderNotices(result)
    if (this.viewName === 'json') {
      this.body.append(this.pre(formatJson(shown)))
      return
    }
    if (this.viewName === 'text') {
      this.body.append(this.pre(formatTsv(shown)))
      return
    }
    if (result.columns.length === 0) {
      const empty = document.createElement('div')
      empty.className = 'dsb-empty'
      empty.textContent = this.copy.dictionary.emptyResult
      this.body.append(empty)
      return
    }
    this.body.append(this.table(result, shown))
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

  /** Build the table view. */
  private table(result: ResultSet, shown: ResultSet): HTMLElement {
    const table = document.createElement('table')
    table.className = 'dsb-table'
    const thead = document.createElement('thead')
    const headRow = document.createElement('tr')
    const indexHead = document.createElement('th')
    indexHead.className = 'dsb-index'
    indexHead.scope = 'col'
    headRow.append(indexHead)
    // A cell holding an unescaped '|' arrives as an extra cell, and the wire has
    // no way to say which cell owned the pipe, so the row is kept whole and the
    // grid widens rather than dropping values.
    const widest = result.rows.reduce((width, row) => Math.max(width, row.length), result.columns.length)
    const visible = this.visibleColumns(widest)
    for (const index of visible) {
      const name = result.columns[index] ?? '?'
      const meta = this.metaFor(name)
      const th = buildHeaderCell(name, index, meta, this.headerDeps(index))
      if (this.numericColumn(result, index, meta)) th.classList.add('dsb-num')
      headRow.append(th)
    }
    thead.append(headRow)
    const tbody = document.createElement('tbody')
    shown.rows.forEach((row, rowIndex) => {
      const tr = document.createElement('tr')
      const indexCell = document.createElement('td')
      indexCell.className = 'dsb-index'
      indexCell.textContent = String(rowIndex + 1)
      tr.append(indexCell)
      visible.forEach((originalIndex, position) => {
        const cell = row[position]
        const td = document.createElement('td')
        if (cell === undefined || cell.isNull) {
          td.className = 'dsb-null'
          td.textContent = 'NULL'
        } else {
          td.textContent = cell.text
          if (cell.text.length > 40) td.title = cell.text
        }
        const name = result.columns[originalIndex] ?? ''
        if (this.numericColumn(result, originalIndex, this.metaFor(name))) td.classList.add('dsb-num')
        td.addEventListener('click', () => {
          this.openDetail(td, name, cell === undefined ? '' : cell.text, cell === undefined || cell.isNull)
        })
        tr.append(td)
      })
      tbody.append(tr)
    })
    table.append(thead, tbody)
    return table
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

  /** Callbacks and current state one header cell needs. */
  private headerDeps(index: number): HeaderCellDeps {
    const state = this.view.current
    return {
      copy: this.copy.dictionary,
      infoLines: this.infoLines && this.catalog.length > 0,
      sort: state.sort,
      filtered: state.filter !== null && state.filter.index === index,
      width: this.widths.get(index) ?? null,
      onOpen: (column, anchor) => { this.openMenu(column, anchor) },
      onResize: (column, width) => { this.resize(column, width) },
    }
  }

  /** Apply a dragged width to the header cell without rebuilding the table. */
  private resize(index: number, width: number): void {
    if (width <= 0) this.widths.delete(index)
    else this.widths.set(index, width)
    const th = this.body.querySelector<HTMLElement>('th[data-column="' + String(index) + '"]')
    if (th === null) return
    th.style.width = width <= 0 ? '' : String(width) + 'px'
    th.style.minWidth = width <= 0 ? '' : String(width) + 'px'
    th.style.maxWidth = width <= 0 ? '' : String(width) + 'px'
  }

  /** Whether every non-null cell in a column looks numeric, or the type says so. */
  private numericColumn(result: ResultSet, index: number, meta: ColumnMeta | undefined): boolean {
    if (meta !== undefined && NUMERIC_TYPE.test(meta.type.toLowerCase())) return true
    let seen = false
    for (const row of result.rows) {
      const cell = row[index]
      if (cell === undefined || cell.isNull) continue
      if (!/^-?\d+(\.\d+)?$/.test(cell.text)) return false
      seen = true
    }
    return seen
  }

  /** Open the per-column menu. */
  private openMenu(index: number, anchor: HTMLElement): void {
    const result = this.result
    if (result === null) return
    const name = result.columns[index] ?? ''
    const state = this.view.current
    const menu = buildColumnMenu(name, this.metaFor(name), state.sort, state.filter !== null && state.filter.index === index, this.copy.dictionary, {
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
    })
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

  /** Show the full value of one cell. */
  private openDetail(anchor: HTMLElement, column: string, text: string, isNull: boolean): void {
    const popover = document.createElement('div')
    popover.className = 'dsb-detail'
    const header = document.createElement('header')
    const title = document.createElement('span')
    title.textContent = this.copy.dictionary.cellDetail + ' · ' + column
    const close = document.createElement('button')
    close.type = 'button'
    close.className = 'dsb-action'
    close.textContent = this.copy.dictionary.close
    close.addEventListener('click', () => { this.popover.close() })
    header.append(title, close)
    const value = document.createElement('div')
    value.textContent = isNull ? 'NULL' : text
    popover.append(header, value)
    this.popover.open(popover, anchor, { className: 'dsb-pop-detail' })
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
    await copyText(text)
    this.onCopyState(true)
    window.setTimeout(() => { this.onCopyState(false) }, 1400)
  }

  /** Copy what the reader sees in the selected format. */
  private async copyCurrent(): Promise<void> {
    const result = this.result
    if (result === null) return
    const shown = this.projected(result)
    const format = this.copySelect.value as CopyFormat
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
async function copyText(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text)
    return
  } catch {
    const area = document.createElement('textarea')
    area.value = text
    area.style.position = 'fixed'
    area.style.opacity = '0'
    document.body.append(area)
    area.select()
    document.execCommand('copy')
    area.remove()
  }
}
