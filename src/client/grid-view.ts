/**
 * What the reader changed about a finished result: multi-column sort order,
 * multi-column operator & distinct-value filters, global quick search, hidden
 * columns, pinned columns, and timestamp formatting.
 *
 * Values only, so every rule here is testable without a DOM, and the panel
 * re-renders from state instead of mutating cells.
 *
 * The result itself is never rewritten: a filtered or sorted view is a
 * projection, and copying/exporting always goes through the same projection
 * the reader sees.
 *
 * @module dsh-sqlboy/client/grid-view
 */

import type { ResultCell } from '../domain/result-set.js'
import type { FilterLogic, FilterOperator } from '../domain/sql-pushdown.js'

export type { FilterLogic, FilterOperator } from '../domain/sql-pushdown.js'

/** Sort direction for one column. */
export type SortDirection = 'asc' | 'desc'

/** Which column orders the grid, and which way. */
export interface SortState {
  /** Column index the rows are ordered by. */
  readonly index: number
  /** Ordering direction. */
  readonly direction: SortDirection
}

/** Legacy single-column substring filter shape (still supported by applyView). */
export interface FilterState {
  /** Column index the filter reads. */
  readonly index: number
  /** Case-insensitive substring every shown row must contain. */
  readonly text: string
}

/** One structured column filter supporting operators and distinct-value sets. */
export interface ColumnFilter {
  /** Stable identifier for removing or updating one rule. */
  readonly id: string
  /** Column index the filter reads. */
  readonly index: number
  /** Comparison operator. */
  readonly operator: FilterOperator
  /** Primary operand text (unused for is_null/not_null/values). */
  readonly value?: string | undefined
  /** Secondary operand text (used by between). */
  readonly valueTo?: string | undefined
  /** Explicit distinct-value allowlist (null entry matches SQL NULL). */
  readonly values?: readonly (string | null)[] | undefined
  /** Match case-sensitively for text operators (default false). */
  readonly caseSensitive?: boolean | undefined
  /** Whether this rule is active (default true). */
  readonly enabled?: boolean | undefined
}

/** Supported comparison operators for distinct-value count queries (e.g. ">1", "=1"). */
export type CountQueryOperator = '>' | '>=' | '<' | '<=' | '=' | '!='

/** Parsed count filter predicate entered in the column value filter search box. */
export interface CountQuery {
  readonly operator: CountQueryOperator
  readonly value: number
}

/** Column used to sort options inside the column value filter popover. */
export type DistinctSortBy = 'value' | 'count'

/** Everything the reader changed about the view. */
export interface ViewState {
  /** Primary sort (mirrors sorts[0] ?? null for compatibility). */
  readonly sort: SortState | null
  /** Multi-column sort list in priority order. */
  readonly sorts?: readonly SortState[] | undefined
  /** Legacy single-column substring filter, or null. */
  readonly filter: FilterState | null
  /** Structured multi-column filters. */
  readonly filters?: readonly ColumnFilter[] | undefined
  /** Combinator across structured filters (default 'and'). */
  readonly filterLogic?: FilterLogic | undefined
  /** Global quick search across all non-hidden columns. */
  readonly quickSearch?: string | undefined
  /** Column indexes the reader hid. */
  readonly hidden: readonly number[]
  /** Column indexes pinned to the left edge. */
  readonly pinned?: readonly number[] | undefined
  /** Column indexes rendered as formatted dates. */
  readonly dates: readonly number[]
}

/** One distinct value count returned for column checklist filtering. */
export interface DistinctValue {
  /** Cell text, or null for SQL NULL. */
  readonly value: string | null
  /** Number of rows holding this value. */
  readonly count: number
}

/** Distinct value summary for a column. */
export interface DistinctSummary {
  readonly items: readonly DistinctValue[]
  readonly totalDistinct: number
  readonly truncated: boolean
}

/** Aggregate statistics over a set of selected cells. */
export interface SelectionStats {
  readonly count: number
  readonly nonNullCount: number
  readonly nullCount: number
  readonly numericCount: number
  readonly sum: number | null
  readonly avg: number | null
  readonly min: number | null
  readonly max: number | null
}

/** The untouched view. */
export const EMPTY_VIEW: ViewState = {
  sort: null,
  sorts: [],
  filter: null,
  filters: [],
  filterLogic: 'and',
  quickSearch: '',
  hidden: [],
  pinned: [],
  dates: [],
}

/** Parse a finite number from a non-empty cell string, or null. */
function parseNumeric(text: string): number | null {
  const trimmed = text.trim()
  if (trimmed.length === 0) return null
  const value = Number(trimmed)
  return Number.isFinite(value) ? value : null
}

/** Compare two non-null values numerically when both parse as numbers, else lexicographically. */
function compareValues(left: string, right: string): number {
  const leftNum = parseNumeric(left)
  const rightNum = parseNumeric(right)
  if (leftNum !== null && rightNum !== null) return leftNum - rightNum
  return left.localeCompare(right)
}

/** Resolve the effective sort list from a ViewState. */
export function effectiveSorts(state: ViewState): readonly SortState[] {
  if (state.sorts !== undefined && state.sorts.length > 0) return state.sorts
  return state.sort === null ? [] : [state.sort]
}

/** Resolve the effective structured filters list from a ViewState. */
export function effectiveFilters(state: ViewState): readonly ColumnFilter[] {
  return state.filters ?? []
}

/** Whether a structured filter rule is enabled (defaults to true). */
export function isFilterEnabled(filter: ColumnFilter): boolean {
  return filter.enabled !== false
}

/**
 * Parse a count-filter predicate such as ">1", "=1", ">=3", "count>1", or "数量>=2".
 * @param raw - raw search input from the value filter popover.
 * @returns parsed count query, or null if the text is a normal value search.
 */
export function parseCountQuery(raw: string): CountQuery | null {
  const trimmed = raw.trim()
  if (trimmed.length === 0) return null
  const stripped = trimmed.replace(/^(?:count|数量)\s*/iu, '')
  const match = /^(>=|<=|!=|<>|==|=|>|<)\s*(\d+)$/.exec(stripped)
  if (match === null) return null
  const rawOp = match[1]
  const rawNum = match[2]
  if (rawOp === undefined || rawNum === undefined) return null
  const value = Number.parseInt(rawNum, 10)
  if (!Number.isFinite(value) || value < 0) return null
  const operator: CountQueryOperator = rawOp === '==' ? '=' : rawOp === '<>' ? '!=' : rawOp as CountQueryOperator
  return { operator, value }
}

/**
 * Evaluate a parsed count predicate against a value's row frequency.
 * @param count - row count for one distinct value.
 * @param query - parsed count query.
 * @returns whether the count satisfies the predicate.
 */
export function matchesCountQuery(count: number, query: CountQuery): boolean {
  switch (query.operator) {
    case '>': return count > query.value
    case '>=': return count >= query.value
    case '<': return count < query.value
    case '<=': return count <= query.value
    case '=': return count === query.value
    case '!=': return count !== query.value
  }
}

/**
 * Sort distinct-value options by value or count in ascending/descending order.
 * @param items - distinct values to sort.
 * @param sortBy - 'value' or 'count'.
 * @param direction - 'asc' or 'desc'.
 * @returns newly sorted array.
 */
export function sortDistinctValues(
  items: readonly DistinctValue[],
  sortBy: DistinctSortBy,
  direction: SortDirection,
): DistinctValue[] {
  const factor = direction === 'asc' ? 1 : -1
  return [...items].sort((left, right) => {
    if (sortBy === 'count' && left.count !== right.count) {
      return factor * (left.count - right.count)
    }
    if (left.value === null || right.value === null) {
      if (left.value === right.value) return 0
      return left.value === null ? 1 : -1
    }
    const delta = compareValues(left.value, right.value)
    return sortBy === 'value' ? factor * delta : delta
  })
}

/**
 * Filter distinct-value options by either a count predicate (e.g. ">1", "=1")
 * or a case-insensitive substring match against the value text.
 * @param items - distinct value options.
 * @param rawQuery - user search string.
 * @returns matching options in their existing order.
 */
export function filterDistinctValues(
  items: readonly DistinctValue[],
  rawQuery: string,
): DistinctValue[] {
  const trimmed = rawQuery.trim()
  if (trimmed.length === 0) return [...items]
  const countQuery = parseCountQuery(trimmed)
  if (countQuery !== null) {
    return items.filter(item => matchesCountQuery(item.count, countQuery))
  }
  const needle = trimmed.toLowerCase()
  return items.filter(item => {
    const label = item.value === null ? 'null' : item.value.toLowerCase()
    return label.includes(needle)
  })
}

/** Whether a single cell matches one structured column filter. */
export function matchesColumnFilter(cell: ResultCell | undefined, filter: ColumnFilter): boolean {
  const isNull = cell === undefined || cell.isNull

  // Distinct-value checklist takes precedence when supplied.
  if (filter.values !== undefined) {
    if (filter.values.length === 0) return false
    if (isNull) return filter.values.includes(null)
    return filter.values.includes(cell.text)
  }

  switch (filter.operator) {
    case 'is_null':
      return isNull
    case 'not_null':
      return !isNull
    default:
      break
  }

  const rawNeedle = filter.value ?? ''
  if (isNull) {
    if (filter.operator === 'contains') return 'null'.includes(rawNeedle.toLowerCase())
    if (filter.operator === 'not_contains' || filter.operator === 'neq') return true
    return false
  }

  const rawText = cell.text
  const caseSensitive = filter.caseSensitive === true
  const text = caseSensitive ? rawText : rawText.toLowerCase()
  const needle = caseSensitive ? rawNeedle : rawNeedle.toLowerCase()

  switch (filter.operator) {
    case 'contains':
      return needle.length === 0 || text.includes(needle)
    case 'not_contains':
      return needle.length === 0 || !text.includes(needle)
    case 'eq': {
      const leftNum = parseNumeric(rawText)
      const rightNum = parseNumeric(rawNeedle)
      if (leftNum !== null && rightNum !== null) return leftNum === rightNum
      return text === needle
    }
    case 'neq': {
      const leftNum = parseNumeric(rawText)
      const rightNum = parseNumeric(rawNeedle)
      if (leftNum !== null && rightNum !== null) return leftNum !== rightNum
      return text !== needle
    }
    case 'starts_with':
      return text.startsWith(needle)
    case 'ends_with':
      return text.endsWith(needle)
    case 'gt':
      return compareValues(rawText, rawNeedle) > 0
    case 'gte':
      return compareValues(rawText, rawNeedle) >= 0
    case 'lt':
      return compareValues(rawText, rawNeedle) < 0
    case 'lte':
      return compareValues(rawText, rawNeedle) <= 0
    case 'between': {
      const to = filter.valueTo ?? ''
      if (rawNeedle.length === 0 || to.length === 0) return true
      return compareValues(rawText, rawNeedle) >= 0 && compareValues(rawText, to) <= 0
    }
    case 'in': {
      const items = rawNeedle.split(/[\n,]/).map(item => item.trim()).filter(Boolean)
      if (items.length === 0) return true
      return items.some(item => {
        const leftNum = parseNumeric(rawText)
        const rightNum = parseNumeric(item)
        if (leftNum !== null && rightNum !== null) return leftNum === rightNum
        return (caseSensitive ? rawText : rawText.toLowerCase()) === (caseSensitive ? item : item.toLowerCase())
      })
    }
    case 'regex': {
      if (rawNeedle.length === 0) return true
      try {
        return new RegExp(rawNeedle, caseSensitive ? '' : 'i').test(rawText)
      } catch {
        return false
      }
    }
    default:
      return true
  }
}

/** Whether a row satisfies the legacy single-column substring filter. */
function matchesLegacyFilter(row: readonly ResultCell[], filter: FilterState): boolean {
  const cell = row[filter.index]
  if (cell === undefined) return false
  const needle = filter.text.toLowerCase()
  if (cell.isNull) return 'null'.includes(needle)
  return cell.text.toLowerCase().includes(needle)
}

/** Whether any visible cell in a row matches the quick search needle. */
function matchesQuickSearch(row: readonly ResultCell[], query: string, hidden: readonly number[]): boolean {
  const needle = query.toLowerCase()
  for (let index = 0; index < row.length; index += 1) {
    if (hidden.includes(index)) continue
    const cell = row[index]
    if (cell === undefined) continue
    if (cell.isNull) {
      if ('null'.includes(needle)) return true
    } else if (cell.text.toLowerCase().includes(needle)) {
      return true
    }
  }
  return false
}

/**
 * Project rows through a view.
 * @param rows - result rows in result order.
 * @param state - ordering, filters, quick search, and hidden columns.
 * @returns the rows to draw, in the order to draw them.
 */
export function applyView(
  rows: readonly (readonly ResultCell[])[],
  state: ViewState,
): readonly (readonly ResultCell[])[] {
  const legacyFilter = state.filter
  const enabledFilters = effectiveFilters(state).filter(isFilterEnabled)
  const conditionFilters = enabledFilters.filter(filter => filter.values === undefined)
  const valueFilters = enabledFilters.filter(filter => filter.values !== undefined)
  const logic = state.filterLogic ?? 'and'
  const quickSearch = (state.quickSearch ?? '').trim()

  const needsFilter = (legacyFilter !== null && legacyFilter.text.length > 0)
    || conditionFilters.length > 0
    || valueFilters.length > 0
    || quickSearch.length > 0

  const filtered = !needsFilter ? rows : rows.filter(row => {
    if (legacyFilter !== null && legacyFilter.text.length > 0 && !matchesLegacyFilter(row, legacyFilter)) {
      return false
    }
    if (conditionFilters.length > 0) {
      const ok = logic === 'or'
        ? conditionFilters.some(filter => matchesColumnFilter(row[filter.index], filter))
        : conditionFilters.every(filter => matchesColumnFilter(row[filter.index], filter))
      if (!ok) return false
    }
    if (valueFilters.length > 0) {
      // Local column value filters always intersect across columns (DBX parity).
      if (!valueFilters.every(filter => matchesColumnFilter(row[filter.index], filter))) {
        return false
      }
    }
    if (quickSearch.length > 0 && !matchesQuickSearch(row, quickSearch, state.hidden)) {
      return false
    }
    return true
  })

  const sorts = effectiveSorts(state)
  if (sorts.length === 0) return filtered

  // A copy is sorted: the result stays in the order the database returned.
  return [...filtered].sort((left, right) => {
    for (const sort of sorts) {
      const direction = sort.direction === 'asc' ? 1 : -1
      const delta = compare(left[sort.index], right[sort.index], direction)
      if (delta !== 0) return delta
    }
    return 0
  })
}

/**
 * Compare two cells: numbers by value, everything else by text. NULL sorts last
 * in both directions, which is what a reader expects of a missing value.
 */
function compare(left: ResultCell | undefined, right: ResultCell | undefined, direction: number): number {
  const leftNull = left === undefined || left.isNull
  const rightNull = right === undefined || right.isNull
  if (leftNull || rightNull) return leftNull === rightNull ? 0 : leftNull ? 1 : -1
  const leftText = left === undefined ? '' : left.text
  const rightText = right === undefined ? '' : right.text
  const leftNumber = parseNumeric(leftText)
  const rightNumber = parseNumeric(rightText)
  if (leftNumber !== null && rightNumber !== null) {
    return direction * (leftNumber - rightNumber)
  }
  return direction * leftText.localeCompare(rightText)
}

/**
 * Collect distinct values and row counts for one column, sorted by frequency
 * descending then value ascending (NULL last).
 * @param rows - rows to scan.
 * @param index - column index.
 * @param limit - maximum distinct values returned.
 * @returns distinct value summary.
 */
export function collectDistinctValues(
  rows: readonly (readonly ResultCell[])[],
  index: number,
  limit = 200,
): DistinctSummary {
  const counts = new Map<string | null, number>()
  for (const row of rows) {
    const cell = row[index]
    const key = cell === undefined || cell.isNull ? null : cell.text
    counts.set(key, (counts.get(key) ?? 0) + 1)
  }
  const all = Array.from(counts.entries(), ([value, count]): DistinctValue => ({ value, count }))
  all.sort((left, right) => {
    if (right.count !== left.count) return right.count - left.count
    if (left.value === null) return 1
    if (right.value === null) return -1
    return compareValues(left.value, right.value)
  })
  return {
    items: all.slice(0, limit),
    totalDistinct: all.length,
    truncated: all.length > limit,
  }
}

/**
 * Collect distinct values for one column after applying all other active
 * filters (condition rules, quick search, and value filters on other columns),
 * while retaining any already-selected value on this column with count 0.
 * @param rows - full result rows.
 * @param state - active view state.
 * @param index - target column index.
 * @param limit - maximum distinct values returned.
 * @returns cross-filtered distinct value summary.
 */
export function collectCrossFilteredDistinctValues(
  rows: readonly (readonly ResultCell[])[],
  state: ViewState,
  index: number,
  limit = 500,
): DistinctSummary {
  const existingValueFilter = effectiveFilters(state).find(
    item => item.index === index && item.values !== undefined && isFilterEnabled(item),
  )
  const otherState: ViewState = {
    ...state,
    sort: null,
    sorts: [],
    filter: state.filter !== null && state.filter.index === index ? null : state.filter,
    filters: effectiveFilters(state).filter(item => !(item.index === index && item.values !== undefined)),
  }
  const scopedRows = applyView(rows, otherState)
  const counts = new Map<string | null, number>()
  for (const row of scopedRows) {
    const cell = row[index]
    const key = cell === undefined || cell.isNull ? null : cell.text
    counts.set(key, (counts.get(key) ?? 0) + 1)
  }
  if (existingValueFilter?.values !== undefined) {
    for (const val of existingValueFilter.values) {
      if (!counts.has(val)) counts.set(val, 0)
    }
  }
  const all = Array.from(counts.entries(), ([value, count]): DistinctValue => ({ value, count }))
  all.sort((left, right) => {
    if (right.count !== left.count) return right.count - left.count
    if (left.value === null) return 1
    if (right.value === null) return -1
    return compareValues(left.value, right.value)
  })
  return {
    items: all.slice(0, limit),
    totalDistinct: all.length,
    truncated: all.length > limit,
  }
}

/**
 * Compute aggregate statistics over a collection of selected cells.
 * @param cells - selected cells.
 * @returns count, non-null count, and numeric sum/avg/min/max.
 */
export function computeSelectionStats(cells: readonly (ResultCell | undefined)[]): SelectionStats {
  let nonNullCount = 0
  let nullCount = 0
  let numericCount = 0
  let sum = 0
  let min = Number.POSITIVE_INFINITY
  let max = Number.NEGATIVE_INFINITY

  for (const cell of cells) {
    if (cell === undefined || cell.isNull) {
      nullCount += 1
      continue
    }
    nonNullCount += 1
    const numeric = parseNumeric(cell.text)
    if (numeric !== null) {
      numericCount += 1
      sum += numeric
      if (numeric < min) min = numeric
      if (numeric > max) max = numeric
    }
  }

  return {
    count: cells.length,
    nonNullCount,
    nullCount,
    numericCount,
    sum: numericCount > 0 ? sum : null,
    avg: numericCount > 0 ? sum / numericCount : null,
    min: numericCount > 0 ? min : null,
    max: numericCount > 0 ? max : null,
  }
}

/** The reader's view of one result, mutated only through these methods. */
export class GridView {
  private state: ViewState = EMPTY_VIEW
  private nextFilterId = 1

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
    const sorts: readonly SortState[] = direction === null ? [] : [{ index, direction }]
    this.state = { ...this.state, sort: sorts[0] ?? null, sorts }
  }

  /**
   * Set sort on one column, optionally preserving other columns for multi-sort.
   * @param index - column index.
   * @param direction - asc, desc, or null to remove this column from sorts.
   * @param multi - keep existing sort columns when true.
   */
  setMultiSort(index: number, direction: SortDirection | null, multi = false): void {
    const existing = effectiveSorts(this.state)
    let next: SortState[]
    if (!multi) {
      next = direction === null ? [] : [{ index, direction }]
    } else if (direction === null) {
      next = existing.filter(entry => entry.index !== index)
    } else {
      const found = existing.findIndex(entry => entry.index === index)
      if (found >= 0) {
        next = existing.map((entry, pos) => (pos === found ? { index, direction } : entry))
      } else {
        next = [...existing, { index, direction }]
      }
    }
    this.state = { ...this.state, sort: next[0] ?? null, sorts: next }
  }

  /**
   * Cycle a column's sort direction: none -> asc -> desc -> none.
   * @param index - column index.
   * @param multi - Shift+click multi-column sort mode.
   */
  toggleSort(index: number, multi = false): void {
    const existing = effectiveSorts(this.state).find(entry => entry.index === index)
    const nextDirection: SortDirection | null = existing === undefined
      ? 'asc'
      : existing.direction === 'asc'
        ? 'desc'
        : null
    this.setMultiSort(index, nextDirection, multi)
  }

  /**
   * Sort direction and 1-based priority for one column, or null if unsorted.
   * @param index - column index.
   * @returns sort rank info or null.
   */
  sortRank(index: number): { readonly direction: SortDirection; readonly priority: number; readonly total: number } | null {
    const sorts = effectiveSorts(this.state)
    const position = sorts.findIndex(entry => entry.index === index)
    const match = position >= 0 ? sorts[position] : undefined
    if (match === undefined) return null
    return { direction: match.direction, priority: position + 1, total: sorts.length }
  }

  /**
   * Legacy single-column substring filter setter.
   * @param index - column to read.
   * @param text - needle, or null to clear.
   */
  setFilter(index: number, text: string | null): void {
    const trimmed = text === null ? '' : text.trim()
    this.state = { ...this.state, filter: trimmed.length === 0 ? null : { index, text: trimmed } }
  }

  /**
   * Add or replace a structured column filter.
   * @param filter - filter definition; if id is omitted, appends a new rule.
   */
  upsertFilter(filter: Omit<ColumnFilter, 'id'> & { readonly id?: string | undefined }): void {
    const current = effectiveFilters(this.state)
    const id = filter.id ?? `f-${String(this.nextFilterId++)}`
    const full: ColumnFilter = {
      id,
      index: filter.index,
      operator: filter.operator,
      ...(filter.value === undefined ? {} : { value: filter.value }),
      ...(filter.valueTo === undefined ? {} : { valueTo: filter.valueTo }),
      ...(filter.values === undefined ? {} : { values: filter.values }),
      ...(filter.caseSensitive === undefined ? {} : { caseSensitive: filter.caseSensitive }),
      ...(filter.enabled === undefined ? {} : { enabled: filter.enabled }),
    }
    const existingIndex = filter.id === undefined ? -1 : current.findIndex(item => item.id === filter.id)
    const next = existingIndex >= 0
      ? current.map((item, pos) => (pos === existingIndex ? full : item))
      : [...current, full]
    this.state = { ...this.state, filters: next }
  }

  /**
   * Atomically replace all condition rules (leaving local column value filters intact)
   * and update the conjunction logic. Used by the DBX-style Filter Builder.
   * @param rules - replacement condition rules.
   * @param logic - AND or OR conjunction across condition rules.
   */
  replaceConditionFilters(rules: readonly Omit<ColumnFilter, 'id'>[], logic: FilterLogic): void {
    const valueFilters = effectiveFilters(this.state).filter(item => item.values !== undefined)
    const nextConditions: ColumnFilter[] = rules.map(rule => ({
      id: `f-${String(this.nextFilterId++)}`,
      index: rule.index,
      operator: rule.operator,
      ...(rule.value === undefined ? {} : { value: rule.value }),
      ...(rule.valueTo === undefined ? {} : { valueTo: rule.valueTo }),
      ...(rule.caseSensitive === undefined ? {} : { caseSensitive: rule.caseSensitive }),
      ...(rule.enabled === undefined ? {} : { enabled: rule.enabled }),
    }))
    this.state = { ...this.state, filters: [...nextConditions, ...valueFilters], filterLogic: logic }
  }

  /** Toggle enabled state of one filter rule by id. */
  toggleFilterEnabled(id: string): void {
    const next = effectiveFilters(this.state).map(item => (
      item.id === id ? { ...item, enabled: item.enabled === false } : item
    ))
    this.state = { ...this.state, filters: next }
  }

  /**
   * Replace the operator filter for one column (keeping distinct-value filters distinct).
   * @param index - column index.
   * @param operator - filter operator.
   * @param value - operand text.
   * @param valueTo - optional second operand for between.
   */
  setColumnOperatorFilter(index: number, operator: FilterOperator, value = '', valueTo = ''): void {
    const trimmed = value.trim()
    const trimmedTo = valueTo.trim()
    const needsValue = operator !== 'is_null' && operator !== 'not_null'
    if (needsValue && trimmed.length === 0) {
      this.removeColumnFilters(index)
      return
    }
    const current = effectiveFilters(this.state).filter(item => !(item.index === index && item.values === undefined))
    const rule: ColumnFilter = {
      id: `f-${String(this.nextFilterId++)}`,
      index,
      operator,
      ...(needsValue ? { value: trimmed } : {}),
      ...(operator === 'between' && trimmedTo.length > 0 ? { valueTo: trimmedTo } : {}),
    }
    this.state = { ...this.state, filters: [...current, rule] }
  }

  /**
   * Set or clear a distinct-values checklist filter for one column.
   * @param index - column index.
   * @param values - selected values, or null to clear.
   */
  setColumnValueFilter(index: number, values: readonly (string | null)[] | null): void {
    const current = effectiveFilters(this.state).filter(item => !(item.index === index && item.values !== undefined))
    if (values === null) {
      this.state = { ...this.state, filters: current }
      return
    }
    const rule: ColumnFilter = {
      id: `f-${String(this.nextFilterId++)}`,
      index,
      operator: 'in',
      values,
    }
    this.state = { ...this.state, filters: [...current, rule] }
  }

  /** Remove only the local value filter for one column, keeping condition rules intact. */
  removeColumnValueFilter(index: number): void {
    const next = effectiveFilters(this.state).filter(item => !(item.index === index && item.values !== undefined))
    this.state = { ...this.state, filters: next }
  }

  /** Remove all local column value filters, keeping condition rules intact. */
  clearValueFilters(): void {
    const next = effectiveFilters(this.state).filter(item => item.values === undefined)
    this.state = { ...this.state, filters: next }
  }

  /** Remove all condition rules and legacy filter, keeping local value filters intact. */
  clearConditionFilters(): void {
    const next = effectiveFilters(this.state).filter(item => item.values !== undefined)
    this.state = { ...this.state, filter: null, filters: next }
  }

  /** Remove one structured filter by id. */
  removeFilter(id: string): void {
    const next = effectiveFilters(this.state).filter(item => item.id !== id)
    this.state = { ...this.state, filters: next }
  }

  /** Remove all filters targeting one column (including legacy filter). */
  removeColumnFilters(index: number): void {
    const next = effectiveFilters(this.state).filter(item => item.index !== index)
    const legacy = this.state.filter !== null && this.state.filter.index === index ? null : this.state.filter
    this.state = { ...this.state, filter: legacy, filters: next }
  }

  /** Clear all filters and quick search while preserving sorts and column settings. */
  clearFilters(): void {
    this.state = { ...this.state, filter: null, filters: [], quickSearch: '' }
  }

  /** Set AND/OR logic for structured filters. */
  setFilterLogic(logic: FilterLogic): void {
    this.state = { ...this.state, filterLogic: logic }
  }

  /** Set global quick search text. */
  setQuickSearch(query: string): void {
    this.state = { ...this.state, quickSearch: query }
  }

  /** Filters currently targeting one column. */
  filtersForColumn(index: number): readonly ColumnFilter[] {
    return effectiveFilters(this.state).filter(item => item.index === index)
  }

  /** All local column value filters currently active. */
  valueFilters(): readonly ColumnFilter[] {
    return effectiveFilters(this.state).filter(item => item.values !== undefined)
  }

  /** All condition filter rules (non-value filters). */
  conditionFilters(): readonly ColumnFilter[] {
    return effectiveFilters(this.state).filter(item => item.values === undefined)
  }

  /** Whether a column has an active local value filter. */
  hasValueFilter(index: number): boolean {
    return effectiveFilters(this.state).some(
      item => item.index === index && item.values !== undefined && isFilterEnabled(item),
    )
  }

  /** Whether a column has any active (enabled) filter. */
  isFiltered(index: number): boolean {
    if (this.state.filter !== null && this.state.filter.index === index && this.state.filter.text.length > 0) {
      return true
    }
    return effectiveFilters(this.state).some(item => item.index === index && isFilterEnabled(item))
  }

  /** Total count of enabled structured filters (condition rules + local value filters) plus legacy filter. */
  get activeFilterCount(): number {
    const legacy = this.state.filter !== null && this.state.filter.text.length > 0 ? 1 : 0
    return legacy + effectiveFilters(this.state).filter(isFilterEnabled).length
  }

  /**
   * Hide one column.
   * @param index - column to hide.
   */
  hide(index: number): void {
    if (this.state.hidden.includes(index)) return
    const pinned = (this.state.pinned ?? []).filter(value => value !== index)
    this.state = { ...this.state, hidden: [...this.state.hidden, index], pinned }
  }

  /** Toggle visibility of one column. */
  toggleHidden(index: number): void {
    if (this.state.hidden.includes(index)) {
      this.state = { ...this.state, hidden: this.state.hidden.filter(value => value !== index) }
    } else {
      this.hide(index)
    }
  }

  /** Invert hidden/visible status across all columns (keeping at least one column visible). */
  invertHidden(totalColumns: number): void {
    const nextHidden: number[] = []
    for (let index = 0; index < totalColumns; index += 1) {
      if (!this.state.hidden.includes(index)) nextHidden.push(index)
    }
    if (nextHidden.length >= totalColumns) return
    const pinned = (this.state.pinned ?? []).filter(index => !nextHidden.includes(index))
    this.state = { ...this.state, hidden: nextHidden, pinned }
  }

  /** Show every hidden column again. */
  showAll(): void {
    this.state = { ...this.state, hidden: [] }
  }

  /** Toggle left-pinning for one column. */
  togglePin(index: number): void {
    const pinned = this.state.pinned ?? []
    const nextPinned = pinned.includes(index)
      ? pinned.filter(value => value !== index)
      : [...pinned, index]
    const nextHidden = this.state.hidden.filter(value => value !== index)
    this.state = { ...this.state, pinned: nextPinned, hidden: nextHidden }
  }

  /** Whether one column is pinned to the left edge. */
  isPinned(index: number): boolean {
    return (this.state.pinned ?? []).includes(index)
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
    return effectiveSorts(this.state).length > 0
      || this.state.filter !== null
      || effectiveFilters(this.state).length > 0
      || (this.state.quickSearch ?? '').trim().length > 0
      || this.state.hidden.length > 0
      || (this.state.pinned ?? []).length > 0
      || this.state.dates.length > 0
  }

  /** Whether any filter or quick search is active. */
  get hasActiveFilter(): boolean {
    return (this.state.filter !== null && this.state.filter.text.length > 0)
      || effectiveFilters(this.state).length > 0
      || (this.state.quickSearch ?? '').trim().length > 0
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
