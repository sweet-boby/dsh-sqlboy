/**
 * One result header cell, plus the menu it opens.
 *
 * DBX shows the column name, the declared type under it, the comment under
 * that, a key badge, and an action menu per column; the same facts are worth
 * having here, with the catalog entries this plugin could resolve.
 *
 * Values only come in; the caller owns popover placement, clipboard writes, and
 * re-rendering.
 *
 * @module dsh-sqlboy/client/grid-header
 */

import type { ColumnMeta } from '../domain/column-meta.js'
import type { SortDirection, SortState } from './grid-view.js'
import type { CopyKey } from './i18n.js'

/** Active copy table. */
export type Copy = Record<CopyKey, string>

/** Width in pixels below which a column cannot be dragged. */
const MIN_WIDTH = 56

/** Width in pixels a drag cannot exceed. */
const MAX_WIDTH = 720

/** What the panel supplies when building a header cell. */
export interface HeaderCellDeps {
  /** Active copy table. */
  readonly copy: Copy
  /** Whether the type and comment lines are shown. */
  readonly infoLines: boolean
  /** Active ordering. */
  readonly sort: SortState | null
  /** Whether the view filters on this column. */
  readonly filtered: boolean
  /** Explicit width in pixels, or null to let the browser size the column. */
  readonly width: number | null
  /**
   * The reader asked for this column's menu.
   * @param index - column index.
   * @param anchor - element to place the menu against.
   */
  readonly onOpen: (index: number, anchor: HTMLElement) => void
  /**
   * The reader dragged this column's edge, or asked it to fit.
   * @param index - column index.
   * @param width - new width in pixels, 0 for automatic.
   */
  readonly onResize: (index: number, width: number) => void
}

/**
 * Build one header cell.
 * @param columnName - name as the result reported it.
 * @param index - column index in the result.
 * @param meta - catalog entry the name resolved to, or undefined.
 * @param deps - copy, view state, and callbacks.
 * @returns the cell to append to the header row.
 */
export function buildHeaderCell(
  columnName: string,
  index: number,
  meta: ColumnMeta | undefined,
  deps: HeaderCellDeps,
): HTMLTableCellElement {
  const d = deps.copy
  const th = document.createElement('th')
  th.scope = 'col'
  th.className = 'dsb-th'
  th.dataset.column = String(index)
  if (meta !== undefined && meta.type.length > 0) th.dataset.type = meta.type
  if (deps.filtered) th.dataset.filtered = 'true'

  const main = document.createElement('button')
  main.type = 'button'
  main.className = 'dsb-th-main'
  main.title = describe(columnName, meta, d)
  main.setAttribute('aria-label', d.columnMenuTitle + ': ' + columnName)

  const top = document.createElement('span')
  top.className = 'dsb-th-top'
  const name = document.createElement('span')
  name.className = 'dsb-th-name'
  name.textContent = columnName
  top.append(name)
  if (meta !== undefined && meta.primaryKey) {
    const key = document.createElement('span')
    key.className = 'dsb-th-key'
    key.textContent = 'PK'
    key.title = d.columnPrimary
    top.append(key)
  }
  if (deps.sort !== null && deps.sort.index === index) {
    const arrow = document.createElement('span')
    arrow.className = 'dsb-th-sort'
    arrow.textContent = deps.sort.direction === 'asc' ? '↑' : '↓'
    arrow.title = deps.sort.direction === 'asc' ? d.sortAsc : d.sortDesc
    top.append(arrow)
  }
  if (deps.filtered) {
    const dot = document.createElement('span')
    dot.className = 'dsb-th-filter'
    dot.textContent = '\u25CF'
    dot.title = d.filterColumn
    top.append(dot)
  }
  main.append(top)

  if (deps.infoLines && meta !== undefined) {
    if (meta.type.length > 0) main.append(line('dsb-th-type', meta.type))
    main.append(line('dsb-th-comment', meta.comment.length > 0 ? meta.comment : d.emptyComment))
  }
  main.addEventListener('click', () => { deps.onOpen(index, th) })
  th.append(main)

  const grip = document.createElement('span')
  grip.className = 'dsb-th-grip'
  grip.title = d.resizeHint
  attachResize(grip, th, index, deps)
  th.append(grip)

  if (deps.width !== null) {
    th.style.width = String(deps.width) + 'px'
    th.style.minWidth = String(deps.width) + 'px'
    th.style.maxWidth = String(deps.width) + 'px'
  }
  return th
}

/** One secondary line under the name. */
function line(className: string, text: string): HTMLElement {
  const span = document.createElement('span')
  span.className = className
  span.textContent = text
  span.title = text
  return span
}

/** Hover text for the cell: name plus whatever the catalog added. */
function describe(columnName: string, meta: ColumnMeta | undefined, d: Copy): string {
  if (meta === undefined) return columnName
  const parts = [columnName]
  if (meta.type.length > 0) parts.push(meta.type)
  if (meta.comment.length > 0) parts.push(meta.comment)
  parts.push(d.columnSource + ': ' + meta.table)
  return parts.join(' · ')
}

/** Drag the right edge to widen, double-click to let the browser fit. */
function attachResize(grip: HTMLElement, th: HTMLElement, index: number, deps: HeaderCellDeps): void {
  grip.addEventListener('pointerdown', event => {
    event.preventDefault()
    event.stopPropagation()
    const startX = event.clientX
    const startWidth = th.getBoundingClientRect().width
    const target = grip
    target.setPointerCapture(event.pointerId)
    const move = (moveEvent: PointerEvent): void => {
      const width = clamp(startWidth + (moveEvent.clientX - startX))
      deps.onResize(index, width)
    }
    const end = (): void => {
      grip.removeEventListener('pointermove', move)
      grip.removeEventListener('pointerup', end)
      grip.removeEventListener('pointercancel', end)
    }
    grip.addEventListener('pointermove', move)
    grip.addEventListener('pointerup', end)
    grip.addEventListener('pointercancel', end)
  })
  grip.addEventListener('dblclick', event => {
    event.preventDefault()
    event.stopPropagation()
    deps.onResize(index, 0)
  })
}

/** Keep a dragged width inside the window the grid accepts. */
function clamp(width: number): number {
  return Math.round(Math.min(Math.max(MIN_WIDTH, width), MAX_WIDTH))
}

/** What the column menu calls back into the panel. */
export interface ColumnMenuHandlers {
  /** Copy the column name. */
  readonly onCopyName: () => void
  /** Copy the column's values, one per line. */
  readonly onCopyValues: () => void
  /**
   * Order by this column, or clear the order.
   * @param direction - chosen direction, or null to clear.
   */
  readonly onSort: (direction: SortDirection | null) => void
  /**
   * Filter on this column, or clear the filter.
   * @param text - needle, or null to clear.
   */
  readonly onFilter: (text: string | null) => void
  /** Copy this column's comment. */
  readonly onCopyComment: () => void
  /** Hide this column. */
  readonly onHide: () => void
  /** Show every hidden column. */
  readonly onShowAll: () => void
}

/**
 * Build the menu one header cell opens: catalog facts first, then the actions,
 * then the filter box.
 * @param columnName - column the menu belongs to.
 * @param meta - catalog entry the name resolved to, or undefined.
 * @param sort - active ordering, so the menu can mark the current one.
 * @param filtered - whether the active filter reads this column.
 * @param copy - active copy table.
 * @param handlers - callbacks into the panel.
 * @returns the menu content.
 */
export function buildColumnMenu(
  columnName: string,
  meta: ColumnMeta | undefined,
  sort: SortState | null,
  filtered: boolean,
  copy: Copy,
  handlers: ColumnMenuHandlers,
): HTMLElement {
  const d = copy
  const menu = document.createElement('div')
  menu.className = 'dsb-menu'

  const title = document.createElement('div')
  title.className = 'dsb-menu-title'
  title.textContent = d.columnMenuTitle
  menu.append(title)

  const grid = document.createElement('dl')
  grid.className = 'dsb-menu-info'
  grid.append(term(d.columnName), fact(columnName, { label: d.copy, title: d.copyColumnName, run: handlers.onCopyName }))
  if (meta !== undefined) {
    if (meta.type.length > 0) grid.append(term(d.columnType), fact(meta.type))
    if (meta.comment.length > 0) {
      grid.append(term(d.columnComment), fact(meta.comment, { label: d.copy, title: d.copyColumnComment, run: handlers.onCopyComment }))
    }
    if (meta.nullable !== null) {
      grid.append(term(d.columnNullable), fact(meta.nullable ? d.yes : d.no))
    }
    grid.append(term(d.columnPrimary), fact(meta.primaryKey ? d.yes : d.no))
    grid.append(term(d.columnSource), fact(meta.table))
  }
  menu.append(grid)

  const actions = document.createElement('div')
  actions.className = 'dsb-menu-actions'
  actions.append(action(d.copyColumnName, handlers.onCopyName))
  actions.append(action(d.copyColumnValues, handlers.onCopyValues))
  actions.append(action(d.sortAsc, () => { handlers.onSort('asc') }, sort !== null && sort.direction === 'asc'))
  actions.append(action(d.sortDesc, () => { handlers.onSort('desc') }, sort !== null && sort.direction === 'desc'))
  if (sort !== null) actions.append(action(d.sortClear, () => { handlers.onSort(null) }))
  actions.append(action(d.hideColumn, handlers.onHide))
  actions.append(action(d.showAllColumns, handlers.onShowAll))
  menu.append(actions)

  const box = document.createElement('div')
  box.className = 'dsb-menu-filter'
  const input = document.createElement('input')
  input.type = 'search'
  input.className = 'dsb-input'
  input.placeholder = d.filterColumn
  input.setAttribute('aria-label', d.filterColumn)
  const apply = document.createElement('button')
  apply.type = 'button'
  apply.className = 'dsb-action'
  apply.textContent = d.filterApply
  apply.addEventListener('click', () => { handlers.onFilter(input.value) })
  input.addEventListener('keydown', event => {
    const keyboard = event as KeyboardEvent
    if (keyboard.key !== 'Enter') return
    keyboard.preventDefault()
    handlers.onFilter(input.value)
  })
  box.append(input, apply)
  if (filtered) {
    const clear = document.createElement('button')
    clear.type = 'button'
    clear.className = 'dsb-action'
    clear.textContent = d.filterClear
    clear.addEventListener('click', () => { handlers.onFilter(null) })
    box.append(clear)
  }
  menu.append(box)
  return menu
}

/** One definition-list term. */
function term(text: string): HTMLElement {
  const dt = document.createElement('dt')
  dt.textContent = text
  return dt
}

/** One definition-list value, optionally with a copy button. */
function fact(text: string, copy?: { readonly label: string; readonly title: string; readonly run: () => void }): HTMLElement {
  const dd = document.createElement('dd')
  const value = document.createElement('span')
  value.textContent = text
  dd.append(value)
  if (copy !== undefined) {
    const button = document.createElement('button')
    button.type = 'button'
    button.className = 'dsb-action dsb-copy-mini'
    button.textContent = copy.label
    button.title = copy.title
    button.setAttribute('aria-label', copy.title)
    button.addEventListener('click', copy.run)
    dd.append(button)
  }
  return dd
}

/** One menu action. */
function action(label: string, run: () => void, active = false): HTMLButtonElement {
  const button = document.createElement('button')
  button.type = 'button'
  button.className = 'dsb-menu-action'
  button.textContent = label
  if (active) button.dataset.active = 'true'
  button.addEventListener('click', run)
  return button
}
