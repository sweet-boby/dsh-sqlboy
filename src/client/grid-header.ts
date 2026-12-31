/**
 * Column header cell, DBX-style local value filter popover, and vertical
 * column context menu.
 *
 * Interaction mirrors DBX's DataGridColumnHeader + DataGridColumnFilterPopover:
 * - Left-clicking the header cycles sort (Shift+click for multi-column sort).
 * - Clicking the funnel button opens a focused local value filter popover with
 *   text & count-predicate search (`>1`, `=1`, `>=N`), sortable Value/Count
 *   headers, clickable rows, and a single Clear / Cancel / Apply footer.
 * - Right-clicking the header opens a clean vertical column context menu with
 *   column metadata, sort/pin/hide, value & condition filter shortcuts, and
 *   copy actions.
 *
 * @module dsh-sqlboy/client/grid-header
 */

import type { ColumnMeta } from '../domain/column-meta.js'
import {
  filterDistinctValues,
  sortDistinctValues,
  type DistinctSortBy,
  type DistinctSummary,
  type FilterOperator,
  type SortDirection,
} from './grid-view.js'
import { fill, type CopyKey } from './i18n.js'

/** Active copy table. */
export type Copy = Record<CopyKey, string>

/** Narrowest a column may be dragged. */
const MIN_WIDTH = 64

/** Widest a column may be dragged. */
const MAX_WIDTH = 640

/** Ordered list of filter operators paired with their localized dictionary keys. */
export const FILTER_OPERATORS: readonly { readonly value: FilterOperator; readonly key: CopyKey }[] = [
  { value: 'eq', key: 'opEq' },
  { value: 'neq', key: 'opNeq' },
  { value: 'contains', key: 'opContains' },
  { value: 'not_contains', key: 'opNotContains' },
  { value: 'starts_with', key: 'opStartsWith' },
  { value: 'ends_with', key: 'opEndsWith' },
  { value: 'gt', key: 'opGt' },
  { value: 'gte', key: 'opGte' },
  { value: 'lt', key: 'opLt' },
  { value: 'lte', key: 'opLte' },
  { value: 'between', key: 'opBetween' },
  { value: 'in', key: 'opIn' },
  { value: 'is_null', key: 'opIsNull' },
  { value: 'not_null', key: 'opNotNull' },
  { value: 'regex', key: 'opRegex' },
]

/** Sort rank display info for one column. */
export interface HeaderSortRank {
  readonly direction: SortDirection
  readonly priority: number
  readonly total: number
}

/** What the panel supplies when building a header. */
export interface HeaderDeps {
  /** Active copy table. */
  readonly copy: Copy
  /** Whether the type and comment lines are shown. */
  readonly infoLines: boolean
  /** Active ordering for this column, or null. */
  readonly sortRank: HeaderSortRank | null
  /** Whether the view filters on this column. */
  readonly filtered: boolean
  /** Whether this column is pinned to the left edge. */
  readonly pinned: boolean
  /** Sticky left offset in px when pinned. */
  readonly stickyLeft?: number | undefined
  /** Column width in pixels, already resolved by the panel. */
  readonly width: number
  readonly dateToggle: { readonly active: boolean; readonly zone: string; readonly run: () => void } | undefined
  /**
   * The reader clicked the header to cycle sort.
   * @param index - column index.
   * @param multi - Shift key held for multi-column sort.
   */
  readonly onSortToggle: (index: number, multi: boolean) => void
  /**
   * The reader clicked the funnel button to open the local value filter popover.
   * @param index - column index.
   * @param anchor - element to place the popover against.
   */
  readonly onOpenValueFilter: (index: number, anchor: HTMLElement) => void
  /**
   * The reader right-clicked the header to open the column context menu.
   * @param index - column index.
   * @param anchor - element to place the menu against.
   */
  readonly onContextMenu: (index: number, anchor: HTMLElement) => void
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
 * @returns the element to append to the header row.
 */
export function buildHeaderCell(
  columnName: string,
  index: number,
  meta: ColumnMeta | undefined,
  deps: HeaderDeps,
): HTMLElement {
  const d = deps.copy
  const cell = document.createElement('div')
  cell.className = 'dsb-th'
  cell.dataset.column = String(index)
  cell.setAttribute('role', 'columnheader')
  if (deps.infoLines && meta !== undefined) cell.dataset.info = 'true'
  if (deps.filtered) cell.dataset.filtered = 'true'
  if (deps.pinned) {
    cell.dataset.pinned = 'true'
    if (deps.stickyLeft !== undefined) cell.style.left = String(deps.stickyLeft) + 'px'
  }
  setWidth(cell, deps.width)

  const headRow = document.createElement('div')
  headRow.className = 'dsb-th-row'

  const main = document.createElement('button')
  main.type = 'button'
  main.className = 'dsb-th-main'
  main.title = hoverText(columnName, meta, d)
  main.setAttribute('aria-label', columnName + ' · ' + d.sortMultiHint)

  const top = document.createElement('span')
  top.className = 'dsb-th-top'
  if (deps.pinned) {
    const pin = document.createElement('span')
    pin.className = 'dsb-th-pin'
    pin.textContent = '\u25C8'
    pin.title = d.pinColumn
    top.append(pin)
  }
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
  } else if (meta !== undefined && meta.key?.toUpperCase() === 'UNI') {
    const key = document.createElement('span')
    key.className = 'dsb-th-key dsb-th-key-uni'
    key.textContent = 'UNI'
    key.title = d.columnUnique
    top.append(key)
  }
  if (deps.sortRank !== null) {
    const arrow = document.createElement('span')
    arrow.className = 'dsb-th-sort'
    const glyph = deps.sortRank.direction === 'asc' ? '\u2191' : '\u2193'
    arrow.textContent = deps.sortRank.total > 1 ? glyph + String(deps.sortRank.priority) : glyph
    arrow.title = deps.sortRank.direction === 'asc' ? d.sortAsc : d.sortDesc
    top.append(arrow)
  }
  main.append(top)

  if (deps.infoLines && meta !== undefined) {
    if (meta.type.length > 0) main.append(line('dsb-th-type', meta.type))
    if (meta.comment.length > 0) main.append(line('dsb-th-comment', meta.comment))
  }
  main.addEventListener('click', event => { deps.onSortToggle(index, event.shiftKey) })
  main.addEventListener('contextmenu', event => {
    event.preventDefault()
    deps.onContextMenu(index, cell)
  })
  headRow.append(main)

  const filterBtn = document.createElement('button')
  filterBtn.type = 'button'
  filterBtn.className = 'dsb-th-menu-btn dsb-th-filter'
  if (deps.filtered) filterBtn.dataset.filtered = 'true'
  filterBtn.title = d.openValueFilter + ': ' + columnName
  filterBtn.setAttribute('aria-label', d.openValueFilter + ': ' + columnName)
  filterBtn.innerHTML = '<svg viewBox="0 0 16 16" width="11" height="11" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"><path d="M2 3h12l-4.6 5.2v4.3l-2.8 1.2V8.2L2 3z"/></svg>'
  filterBtn.addEventListener('click', event => {
    event.stopPropagation()
    deps.onOpenValueFilter(index, filterBtn)
  })
  filterBtn.addEventListener('contextmenu', event => {
    event.preventDefault()
    event.stopPropagation()
    deps.onContextMenu(index, cell)
  })
  headRow.append(filterBtn)
  cell.append(headRow)

  const date = deps.dateToggle
  if (date !== undefined) {
    const toggle = document.createElement('button')
    toggle.type = 'button'
    toggle.className = 'dsb-action dsb-date-toggle'
    toggle.textContent = date.active ? d.showTimestamp : d.showDateTime
    toggle.title = `${toggle.textContent} · ${columnName} · ${date.zone}`
    toggle.setAttribute('aria-label', toggle.title)
    toggle.addEventListener('click', date.run)
    cell.append(toggle)
  }

  const grip = document.createElement('span')
  grip.className = 'dsb-th-grip'
  grip.title = d.resizeHint
  grip.setAttribute('aria-hidden', 'true')
  attachResize(grip, cell, index, deps)
  cell.append(grip)
  return cell
}

/**
 * Set one column's width on a header and its cells.
 * @param element - the header cell, used to find the grid it belongs to.
 * @param index - column index.
 * @param width - width in pixels.
 */
export function applyWidth(element: HTMLElement, index: number, width: number): void {
  const grid = element.closest('.dsb-grid')
  if (grid === null) {
    setWidth(element, width)
    return
  }
  for (const node of Array.from(grid.querySelectorAll<HTMLElement>('[data-column="' + String(index) + '"]'))) {
    setWidth(node, width)
  }
}

/** One secondary line under the name. */
function line(className: string, text: string): HTMLElement {
  const span = document.createElement('span')
  span.className = className
  span.textContent = text
  span.title = text
  return span
}

/** Hover text for the header: name plus whatever the catalog added. */
function hoverText(columnName: string, meta: ColumnMeta | undefined, d: Copy): string {
  if (meta === undefined) return columnName + '\n' + d.sortMultiHint
  const title = meta.sourceColumn && meta.sourceColumn.toLowerCase() !== columnName.toLowerCase()
    ? `${columnName} ← ${meta.sourceColumn}`
    : columnName
  const parts = [title]
  if (meta.type.length > 0) parts.push(meta.type)
  if (meta.primaryKey) parts.push('PK')
  else if (meta.key === 'UNI') parts.push('UNI (' + d.columnUnique + ')')
  else if (meta.key === 'MUL') parts.push('MUL (' + d.columnIndex + ')')
  if (meta.comment.length > 0) parts.push(meta.comment)
  parts.push(d.columnNullable + ': ' + (meta.nullable === null ? '?' : meta.nullable ? d.yes : d.no))
  if (meta.defaultValue !== null) parts.push(d.columnDefault + ': ' + (meta.defaultValue === '' ? "''" : meta.defaultValue))
  if (meta.extra !== undefined && meta.extra.length > 0) parts.push(d.columnExtra + ': ' + meta.extra)
  if (meta.table.length > 0) parts.push(d.columnSource + ': ' + meta.table)
  return parts.join(' · ') + '\n' + d.sortMultiHint
}

/** Drag the right edge to widen, double-click to fit the content. */
function attachResize(grip: HTMLElement, cell: HTMLElement, index: number, deps: HeaderDeps): void {
  grip.addEventListener('pointerdown', event => {
    event.preventDefault()
    event.stopPropagation()
    const startX = event.clientX
    const startWidth = cell.getBoundingClientRect().width
    grip.setPointerCapture(event.pointerId)
    const move = (moveEvent: PointerEvent): void => {
      deps.onResize(index, clamp(startWidth + (moveEvent.clientX - startX)))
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

/** Keep a dragged width inside the range the grid accepts. */
function clamp(width: number): number {
  return Math.round(Math.min(Math.max(MIN_WIDTH, width), MAX_WIDTH))
}

/** Write one width, or clear it for automatic sizing. */
function setWidth(element: HTMLElement, width: number): void {
  element.style.width = width > 0 ? String(width) + 'px' : ''
  element.style.minWidth = width > 0 ? String(width) + 'px' : ''
  element.style.maxWidth = width > 0 ? String(width) + 'px' : ''
}

/** Options supplied to buildColumnValueFilterPopover. */
export interface ColumnValueFilterOptions {
  readonly columnName: string
  readonly distinct: DistinctSummary
  /** Existing selected values for this column, or undefined when no value filter is active. */
  readonly activeValues: readonly (string | null)[] | undefined
  readonly copy: Copy
  readonly onApply: (values: readonly (string | null)[] | null) => void
  readonly onClear: () => void
  readonly onCancel: () => void
}

/** Result from buildColumnValueFilterPopover: root element + initial focus target. */
export interface ValueFilterPopoverHandle {
  readonly element: HTMLElement
  readonly focusInput: () => void
}

/**
 * Build the focused DBX-style local column value filter popover:
 * - Centered column title bar
 * - Search bar supporting text & count predicates (`>1`, `=1`, `>=N`) + `>1`/`=1` quick pills
 * - Sortable 3-column header (`[checkbox] | 值 ↕ | 数量 ↕`)
 * - Scrollable value checklist with clickable rows and right-aligned counts
 * - Clean 3-button footer (`清除` | `取消` `应用`)
 * @param options - column name, cross-filtered distinct values, current selection, copy, and callbacks.
 * @returns root popover element and input focus helper.
 */
export function buildColumnValueFilterPopover(options: ColumnValueFilterOptions): ValueFilterPopoverHandle {
  const { columnName, distinct, activeValues, copy: d } = options
  const hasExistingFilter = activeValues !== undefined
  const selected = new Set<string | null>(
    hasExistingFilter ? activeValues : distinct.items.map(item => item.value),
  )

  let sortBy: DistinctSortBy = 'value'
  let sortDir: SortDirection = 'asc'

  const root = document.createElement('div')
  root.className = 'dsb-vf'

  // 1. Centered column title header
  const head = document.createElement('div')
  head.className = 'dsb-vf-head'
  const title = document.createElement('span')
  title.className = 'dsb-vf-title'
  title.textContent = columnName
  title.title = columnName
  const summaryBadge = document.createElement('span')
  summaryBadge.className = 'dsb-vf-summary'
  head.append(title, summaryBadge)

  // 2. Search input + >1 / =1 quick count-filter pills
  const searchRow = document.createElement('div')
  searchRow.className = 'dsb-vf-search-row'

  const searchBox = document.createElement('div')
  searchBox.className = 'dsb-vf-search-box'

  const searchIcon = document.createElement('span')
  searchIcon.className = 'dsb-vf-search-icon'
  searchIcon.setAttribute('aria-hidden', 'true')
  searchIcon.innerHTML = '<svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.6"><circle cx="7" cy="7" r="4.5"/><path d="M10.5 10.5L14 14" stroke-linecap="round"/></svg>'

  const searchInput = document.createElement('input')
  searchInput.type = 'text'
  searchInput.className = 'dsb-vf-search-input'
  searchInput.placeholder = d.searchValueOrCount
  searchInput.setAttribute('aria-label', d.searchValueOrCount)
  searchInput.autocomplete = 'off'
  searchInput.spellcheck = false

  const clearSearchBtn = document.createElement('button')
  clearSearchBtn.type = 'button'
  clearSearchBtn.className = 'dsb-vf-search-clear'
  clearSearchBtn.textContent = '×'
  clearSearchBtn.title = d.clear
  clearSearchBtn.setAttribute('aria-label', d.clear)
  clearSearchBtn.hidden = true

  searchBox.append(searchIcon, searchInput, clearSearchBtn)

  const dupPill = document.createElement('button')
  dupPill.type = 'button'
  dupPill.className = 'dsb-vf-pill'
  dupPill.textContent = '>1'
  dupPill.title = d.duplicatesOnly
  dupPill.setAttribute('aria-label', d.duplicatesOnly)

  const uniqPill = document.createElement('button')
  uniqPill.type = 'button'
  uniqPill.className = 'dsb-vf-pill'
  uniqPill.textContent = '=1'
  uniqPill.title = d.uniqueOnly
  uniqPill.setAttribute('aria-label', d.uniqueOnly)

  searchRow.append(searchBox, dupPill, uniqPill)

  // 3. Sortable 3-column list header: [select-all] [值 ↕] [数量 ↕]
  const colsHead = document.createElement('div')
  colsHead.className = 'dsb-vf-cols'

  const selectAllCb = document.createElement('input')
  selectAllCb.type = 'checkbox'
  selectAllCb.className = 'dsb-vf-cb'
  selectAllCb.setAttribute('aria-label', d.selectAll)

  const sortValueBtn = document.createElement('button')
  sortValueBtn.type = 'button'
  sortValueBtn.className = 'dsb-vf-col-btn dsb-vf-col-val'

  const sortCountBtn = document.createElement('button')
  sortCountBtn.type = 'button'
  sortCountBtn.className = 'dsb-vf-col-btn dsb-vf-col-cnt'

  colsHead.append(selectAllCb, sortValueBtn, sortCountBtn)

  // 4. Scrollable value list
  const list = document.createElement('div')
  list.className = 'dsb-vf-list'

  // 5. Clean 3-button footer: Clear (left) | Cancel + Apply (right)
  const footer = document.createElement('div')
  footer.className = 'dsb-vf-footer'

  const clearBtn = document.createElement('button')
  clearBtn.type = 'button'
  clearBtn.className = 'dsb-vf-btn dsb-vf-btn-ghost'
  clearBtn.textContent = d.clear

  const rightBtns = document.createElement('div')
  rightBtns.className = 'dsb-vf-footer-right'

  const cancelBtn = document.createElement('button')
  cancelBtn.type = 'button'
  cancelBtn.className = 'dsb-vf-btn dsb-vf-btn-secondary'
  cancelBtn.textContent = d.cancel

  const applyBtn = document.createElement('button')
  applyBtn.type = 'button'
  applyBtn.className = 'dsb-vf-btn dsb-vf-btn-primary'
  applyBtn.textContent = d.filterApply

  rightBtns.append(cancelBtn, applyBtn)
  footer.append(clearBtn, rightBtns)

  root.append(head, searchRow, colsHead, list, footer)

  const currentVisible = (): ReturnType<typeof sortDistinctValues> => {
    const filtered = filterDistinctValues(distinct.items, searchInput.value)
    return sortDistinctValues(filtered, sortBy, sortDir)
  }

  const effectiveSelectedValues = (): (string | null)[] => {
    const hasQuery = searchInput.value.trim().length > 0
    const pool = hasQuery ? currentVisible() : distinct.items
    return pool.filter(item => selected.has(item.value)).map(item => item.value)
  }

  const syncHeaderAndFooter = (visible: readonly { readonly value: string | null; readonly count: number }[]): void => {
    const trimmed = searchInput.value.trim()
    clearSearchBtn.hidden = searchInput.value.length === 0
    dupPill.dataset.active = String(trimmed === '>1')
    uniqPill.dataset.active = String(trimmed === '=1')

    const valGlyph = sortBy === 'value' ? (sortDir === 'asc' ? ' \u2191' : ' \u2193') : ' \u2195'
    const cntGlyph = sortBy === 'count' ? (sortDir === 'asc' ? ' \u2191' : ' \u2193') : ' \u2195'
    sortValueBtn.textContent = d.valueColumnLabel + valGlyph
    sortValueBtn.dataset.active = String(sortBy === 'value')
    sortCountBtn.textContent = d.countColumnLabel + cntGlyph
    sortCountBtn.dataset.active = String(sortBy === 'count')

    let checkedVisible = 0
    for (const item of visible) {
      if (selected.has(item.value)) checkedVisible += 1
    }
    selectAllCb.disabled = visible.length === 0
    selectAllCb.checked = visible.length > 0 && checkedVisible === visible.length
    selectAllCb.indeterminate = checkedVisible > 0 && checkedVisible < visible.length

    const poolTotal = trimmed.length > 0 ? visible.length : distinct.items.length
    const effective = effectiveSelectedValues()
    summaryBadge.textContent = fill(d.selectedCount, {
      selected: String(effective.length),
      total: String(poolTotal),
    })

    const isAllUnfiltered = trimmed.length === 0 && effective.length === distinct.items.length && !distinct.truncated
    clearBtn.disabled = !hasExistingFilter && isAllUnfiltered
    applyBtn.disabled = effective.length === 0
  }

  const renderList = (): void => {
    const visible = currentVisible()
    syncHeaderAndFooter(visible)
    list.replaceChildren()

    if (visible.length === 0) {
      const empty = document.createElement('div')
      empty.className = 'dsb-vf-empty'
      empty.textContent = d.noValues
      list.append(empty)
      return
    }

    const fragment = document.createDocumentFragment()
    for (const item of visible) {
      const row = document.createElement('div')
      row.className = 'dsb-vf-item'
      if (item.count === 0) row.dataset.zero = 'true'

      const cb = document.createElement('input')
      cb.type = 'checkbox'
      cb.className = 'dsb-vf-cb'
      cb.checked = selected.has(item.value)
      cb.tabIndex = -1

      const label = document.createElement('span')
      label.className = item.value === null || item.value === ''
        ? 'dsb-vf-label dsb-null'
        : 'dsb-vf-label'
      label.textContent = item.value === null
        ? 'NULL'
        : item.value === ''
          ? d.emptyStringLabel
          : item.value
      label.title = item.value === null ? 'NULL' : item.value

      const count = document.createElement('span')
      count.className = 'dsb-vf-count'
      count.textContent = String(item.count)

      const toggleRow = (): void => {
        const nextChecked = !selected.has(item.value)
        if (nextChecked) selected.add(item.value)
        else selected.delete(item.value)
        cb.checked = nextChecked
        syncHeaderAndFooter(currentVisible())
      }

      row.addEventListener('click', event => {
        if (event.target === cb) return
        toggleRow()
      })
      cb.addEventListener('change', () => {
        if (cb.checked) selected.add(item.value)
        else selected.delete(item.value)
        syncHeaderAndFooter(currentVisible())
      })

      row.append(cb, label, count)
      fragment.append(row)
    }
    list.append(fragment)
  }

  const commitApply = (): void => {
    const effective = effectiveSelectedValues()
    if (effective.length === 0) return
    const hasQuery = searchInput.value.trim().length > 0
    if (!hasQuery && effective.length === distinct.items.length && !distinct.truncated) {
      options.onApply(null)
    } else {
      options.onApply(effective)
    }
  }

  searchInput.addEventListener('input', renderList)
  searchInput.addEventListener('keydown', event => {
    if (event.key === 'Enter') {
      event.preventDefault()
      commitApply()
    }
  })

  clearSearchBtn.addEventListener('click', () => {
    searchInput.value = ''
    renderList()
    searchInput.focus()
  })

  dupPill.addEventListener('click', () => {
    searchInput.value = searchInput.value.trim() === '>1' ? '' : '>1'
    renderList()
    searchInput.focus()
  })

  uniqPill.addEventListener('click', () => {
    searchInput.value = searchInput.value.trim() === '=1' ? '' : '=1'
    renderList()
    searchInput.focus()
  })

  selectAllCb.addEventListener('change', () => {
    const visible = currentVisible()
    for (const item of visible) {
      if (selectAllCb.checked) selected.add(item.value)
      else selected.delete(item.value)
    }
    renderList()
  })

  sortValueBtn.addEventListener('click', () => {
    if (sortBy === 'value') sortDir = sortDir === 'asc' ? 'desc' : 'asc'
    else {
      sortBy = 'value'
      sortDir = 'asc'
    }
    renderList()
  })

  sortCountBtn.addEventListener('click', () => {
    if (sortBy === 'count') sortDir = sortDir === 'desc' ? 'asc' : 'desc'
    else {
      sortBy = 'count'
      sortDir = 'desc'
    }
    renderList()
  })

  clearBtn.addEventListener('click', () => { options.onClear() })
  cancelBtn.addEventListener('click', () => { options.onCancel() })
  applyBtn.addEventListener('click', commitApply)

  renderList()

  return {
    element: root,
    focusInput: () => { searchInput.focus() },
  }
}

/** Handlers for the right-click vertical column context menu. */
export interface ColumnContextMenuHandlers {
  readonly onSort: (direction: SortDirection | null) => void
  readonly onOpenValueFilter: () => void
  readonly onOpenConditionFilter: () => void
  readonly onClearColumnFilter: () => void
  readonly onPinToggle: () => void
  readonly onHide: () => void
  readonly onShowAll: () => void
  readonly onCopyName: () => void
  readonly onCopyComment: () => void
  readonly onCopyValues: () => void
  readonly onCopyInList: () => void
}

/** Options supplied to buildColumnContextMenu. */
export interface ColumnContextMenuOptions {
  readonly columnName: string
  readonly meta: ColumnMeta | undefined
  readonly sortRank: HeaderSortRank | null
  readonly filtered: boolean
  readonly pinned: boolean
  readonly hasHiddenColumns: boolean
  readonly copy: Copy
  readonly handlers: ColumnContextMenuHandlers
}

/**
 * Build the clean vertical right-click column context menu (DBX parity).
 * @param options - column metadata, current sort/filter/pin flags, copy, and handlers.
 * @returns the context menu container element.
 */
export function buildColumnContextMenu(options: ColumnContextMenuOptions): HTMLElement {
  const { columnName, meta, sortRank, filtered, pinned, hasHiddenColumns, copy: d, handlers } = options
  const menu = document.createElement('div')
  menu.className = 'dsb-ctx-menu dsb-col-ctx'

  // Compact metadata header
  const metaHeader = document.createElement('div')
  metaHeader.className = 'dsb-col-ctx-head'
  const nameRow = document.createElement('div')
  nameRow.className = 'dsb-col-ctx-name-row'
  const nameEl = document.createElement('strong')
  nameEl.className = 'dsb-col-ctx-name'
  nameEl.textContent = meta?.sourceColumn && meta.sourceColumn.toLowerCase() !== columnName.toLowerCase()
    ? `${columnName} ← ${meta.sourceColumn}`
    : columnName
  nameRow.append(nameEl)
  if (meta !== undefined && meta.primaryKey) {
    const pk = document.createElement('span')
    pk.className = 'dsb-th-key'
    pk.textContent = 'PK'
    nameRow.append(pk)
  } else if (meta !== undefined && (meta.key === 'UNI' || meta.key === 'MUL')) {
    const badge = document.createElement('span')
    badge.className = meta.key === 'UNI' ? 'dsb-th-key dsb-th-key-uni' : 'dsb-th-key'
    badge.textContent = meta.key
    badge.title = meta.key === 'UNI' ? d.columnUnique : d.columnIndex
    nameRow.append(badge)
  }
  metaHeader.append(nameRow)
  if (meta !== undefined) {
    const detailParts: string[] = []
    if (meta.type.length > 0) detailParts.push(meta.type)
    if (meta.nullable !== null) detailParts.push(meta.nullable ? 'NULL' : 'NOT NULL')
    if (meta.defaultValue !== null) detailParts.push('DEFAULT ' + (meta.defaultValue === '' ? "''" : meta.defaultValue))
    if (meta.extra !== undefined && meta.extra.length > 0) detailParts.push(meta.extra)
    if (meta.table.length > 0) detailParts.push(meta.table)
    if (detailParts.length > 0) {
      const sub = document.createElement('div')
      sub.className = 'dsb-col-ctx-sub'
      sub.textContent = detailParts.join(' · ')
      metaHeader.append(sub)
    }
    if (meta.comment.length > 0) {
      const comment = document.createElement('div')
      comment.className = 'dsb-col-ctx-comment'
      comment.textContent = meta.comment
      metaHeader.append(comment)
    }
  }
  menu.append(metaHeader)

  const addItem = (label: string, run: () => void, active = false): void => {
    const btn = document.createElement('button')
    btn.type = 'button'
    btn.className = 'dsb-ctx-item'
    if (active) btn.dataset.active = 'true'
    btn.textContent = label
    btn.addEventListener('click', run)
    menu.append(btn)
  }

  const addSep = (): void => {
    const sep = document.createElement('div')
    sep.className = 'dsb-ctx-sep'
    menu.append(sep)
  }

  addSep()
  addItem(d.sortAsc, () => { handlers.onSort('asc') }, sortRank?.direction === 'asc')
  addItem(d.sortDesc, () => { handlers.onSort('desc') }, sortRank?.direction === 'desc')
  if (sortRank !== null) addItem(d.sortClear, () => { handlers.onSort(null) })

  addSep()
  addItem(d.valueFilterAction, handlers.onOpenValueFilter)
  addItem(d.addConditionAction, handlers.onOpenConditionFilter)
  if (filtered) addItem(d.clearColumnFilter, handlers.onClearColumnFilter)

  addSep()
  addItem(pinned ? d.unpinColumn : d.pinColumn, handlers.onPinToggle, pinned)
  addItem(d.hideColumn, handlers.onHide)
  if (hasHiddenColumns) addItem(d.showAllColumns, handlers.onShowAll)

  addSep()
  addItem(d.copyColumnName, handlers.onCopyName)
  if (meta !== undefined && meta.comment.length > 0) {
    addItem(d.copyColumnComment, handlers.onCopyComment)
  }
  addItem(d.copyColumnValues, handlers.onCopyValues)
  addItem(d.copyColumnIn, handlers.onCopyInList)

  return menu
}
