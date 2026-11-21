/**
 * What the reader changed about a finished result: sort order, one column
 * filter, hidden columns. Values only, so every rule here is testable without a
 * DOM, and the panel re-renders from state instead of mutating cells.
 *
 * The result itself is never rewritten: a filtered or sorted view is a
 * projection, and copying always goes through the same projection the reader
 * sees.
 *
 * @module dsh-sqlboy/client/grid-view
 */

import type { ResultCell } from '../domain/result-set.js'

/** Sort direction for one column. */
export type SortDirection = 'asc' | 'desc'

/** Which column orders the grid, and which way. */
export interface SortState {
  /** Column index the rows are ordered by. */
  readonly index: number
  /** Ordering direction. */
  readonly direction: SortDirection
}

/** Which column is filtered, and on what text. */
export interface FilterState {
  /** Column index the filter reads. */
  readonly index: number
  /** Case-insensitive substring every shown row must contain. */
  readonly text: string
}

/** Everything the reader changed about the view. */
export interface ViewState {
  /** Active ordering, or null for result order. */
  readonly sort: SortState | null
  /** Active column filter, or null. */
  readonly filter: FilterState | null
  /** Column indexes the reader hid. */
  readonly hidden: readonly number[]
  readonly dates: readonly number[]
}

/** The untouched view. */
export const EMPTY_VIEW: ViewState = { sort: null, filter: null, hidden: [], dates: [] }

/**
 * Project rows through a view.
 * @param rows - result rows in result order.
 * @param state - ordering, filter, and hidden columns.
 * @returns the rows to draw, in the order to draw them.
 */
export function applyView(
  rows: readonly (readonly ResultCell[])[],
  state: ViewState,
): readonly (readonly ResultCell[])[] {
  const filter = state.filter
  const filtered = filter === null || filter.text.length === 0
    ? rows
    : rows.filter(row => matches(row, filter))
  const sort = state.sort
  if (sort === null) return filtered
  const direction = sort.direction === 'asc' ? 1 : -1
  // A copy is sorted: the result stays in the order the database returned.
  return [...filtered].sort((left, right) => compare(left[sort.index], right[sort.index], direction))
}

/** Whether a row satisfies the active filter. */
function matches(row: readonly ResultCell[], filter: FilterState): boolean {
  const cell = row[filter.index]
  if (cell === undefined) return false
  const needle = filter.text.toLowerCase()
  if (cell.isNull) return 'null'.includes(needle)
  return cell.text.toLowerCase().includes(needle)
}

/**
 * Compare two cells: numbers by value, everything else by text. NULL sorts last
 * in both directions, which is what a reader expects of a missing value.
 * @param left - left cell.
 * @param right - right cell.
 * @param direction - 1 for ascending, -1 for descending.
 * @returns the ordering.
 */
function compare(left: ResultCell | undefined, right: ResultCell | undefined, direction: number): number {
  const leftNull = left === undefined || left.isNull
  const rightNull = right === undefined || right.isNull
  if (leftNull || rightNull) return leftNull === rightNull ? 0 : leftNull ? 1 : -1
  const leftText = left === undefined ? '' : left.text
  const rightText = right === undefined ? '' : right.text
  const leftNumber = Number(leftText)
  const rightNumber = Number(rightText)
  if (leftText.trim() !== '' && rightText.trim() !== '' && Number.isFinite(leftNumber) && Number.isFinite(rightNumber)) {
    return direction * (leftNumber - rightNumber)
  }
  return direction * leftText.localeCompare(rightText)
}

/** The reader's view of one result, mutated only through these methods. */
export class GridView {
  private state: ViewState = EMPTY_VIEW

  /** The current view. */
  get current(): ViewState {
    return this.state
  }

  /**
   * Sort by one column, replacing any previous order.
   * @param index - column to order by.
   * @param direction - ordering direction, or null to clear.
   */
  setSort(index: number, direction: SortDirection | null): void {
    this.state = { ...this.state, sort: direction === null ? null : { index, direction } }
  }

  /**
   * Filter one column by substring, replacing any previous filter.
   * @param index - column to read.
   * @param text - needle, or null to clear.
   */
  setFilter(index: number, text: string | null): void {
    const trimmed = text === null ? '' : text.trim()
    this.state = { ...this.state, filter: trimmed.length === 0 ? null : { index, text: trimmed } }
  }

  /**
   * Hide one column.
   * @param index - column to hide.
   */
  hide(index: number): void {
    if (this.state.hidden.includes(index)) return
    this.state = { ...this.state, hidden: [...this.state.hidden, index] }
  }

  /** Show every hidden column again. */
  showAll(): void {
    this.state = { ...this.state, hidden: [] }
  }

  /** Toggle date display for a result column. */
  toggleDate(index: number): void {
    const dates = this.state.dates
    this.state = { ...this.state, dates: dates.includes(index) ? dates.filter(value => value !== index) : [...dates, index] }
  }

  /** Drop every change, returning to result order and all columns. */
  reset(): void {
    this.state = EMPTY_VIEW
  }

  /** Whether anything deviates from the untouched view. */
  get isActive(): boolean {
    return this.state.sort !== null || this.state.filter !== null || this.state.hidden.length > 0 || this.state.dates.length > 0
  }

  /**
   * Whether one column is hidden.
   * @param index - column index.
   * @returns true when the reader hid it.
   */
  isHidden(index: number): boolean {
    return this.state.hidden.includes(index)
  }
}
