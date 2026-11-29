/**
 * DBX-style multi-rule Filter Builder popover with an embedded Local Value
 * Filter Summary banner.
 *
 * Mirrors DBX's DataGridFilterBuilder.vue + DataGridLocalFilterSummary.vue:
 * - Active column value filters appear in a blue-tinted summary box at the top
 *   with one-click edit and per-column / clear-all controls.
 * - Condition rules sit in a clean multi-row visual editor with enable/disable
 *   toggles, column/operator selectors, operator-aware value inputs (single,
 *   start..end range, or none for IS NULL / IS NOT NULL), AND/OR conjunction
 *   toggle, + Add condition, Reset, Cancel, and primary Apply.
 *
 * @module dsh-sqlboy/client/grid-filter-builder
 */

import { FILTER_OPERATORS, type Copy } from './grid-header.js'
import type { ColumnFilter, FilterLogic, FilterOperator } from './grid-view.js'

/** Editable draft representation of one condition rule inside the builder. */
interface DraftRule {
  index: number
  operator: FilterOperator
  value: string
  valueTo: string
  enabled: boolean
}

/** Options supplied to buildFilterBuilderPopover. */
export interface FilterBuilderOptions {
  readonly columns: readonly string[]
  readonly conditionFilters: readonly ColumnFilter[]
  readonly valueFilters: readonly ColumnFilter[]
  readonly logic: FilterLogic
  /** Optional column index to pre-seed a new condition row for. */
  readonly seedColumnIndex?: number | undefined
  readonly copy: Copy
  readonly onApply: (rules: readonly Omit<ColumnFilter, 'id'>[], logic: FilterLogic) => void
  readonly onClearValueFilter: (columnIndex: number) => void
  readonly onClearAllValueFilters: () => void
  readonly onEditValueFilter: (columnIndex: number) => void
  readonly onCancel: () => void
}

/** Return handle for focusing the builder's first editable input. */
export interface FilterBuilderHandle {
  readonly element: HTMLElement
  readonly focusFirst: () => void
}

/** Whether an operator requires a primary operand value. */
function operatorNeedsValue(operator: FilterOperator): boolean {
  return operator !== 'is_null' && operator !== 'not_null'
}

/** Format a compact preview of selected distinct values for the local summary. */
function formatValueListPreview(values: readonly (string | null)[]): string {
  const shown = values.slice(0, 2).map(val => (val === null ? 'NULL' : val === '' ? '""' : val)).join(', ')
  const rest = values.length > 2 ? ` +${String(values.length - 2)}` : ''
  return shown + rest
}

/**
 * Build the DBX-style Filter Builder popover.
 * @param options - columns, current filters, logic, copy, and callbacks.
 * @returns root element and focus helper.
 */
export function buildFilterBuilderPopover(options: FilterBuilderOptions): FilterBuilderHandle {
  const { columns, copy: d } = options
  let logic: FilterLogic = options.logic
  let localFilters = [...options.valueFilters]

  const drafts: DraftRule[] = options.conditionFilters.map(rule => ({
    index: rule.index,
    operator: rule.operator,
    value: rule.value ?? '',
    valueTo: rule.valueTo ?? '',
    enabled: rule.enabled !== false,
  }))

  if (options.seedColumnIndex !== undefined) {
    drafts.push({
      index: options.seedColumnIndex,
      operator: 'eq',
      value: '',
      valueTo: '',
      enabled: true,
    })
  } else if (drafts.length === 0 && columns.length > 0) {
    drafts.push({
      index: 0,
      operator: 'contains',
      value: '',
      valueTo: '',
      enabled: true,
    })
  }

  const root = document.createElement('div')
  root.className = 'dsb-fb'

  // 1. Header with title + AND/OR segmented toggle
  const head = document.createElement('div')
  head.className = 'dsb-fb-head'

  const title = document.createElement('span')
  title.className = 'dsb-fb-title'
  title.textContent = d.filterBuilderTitle

  const logicGroup = document.createElement('div')
  logicGroup.className = 'dsb-fb-logic'
  logicGroup.setAttribute('role', 'group')
  logicGroup.setAttribute('aria-label', d.filterLogicHint)

  const andBtn = document.createElement('button')
  andBtn.type = 'button'
  andBtn.className = 'dsb-fb-logic-btn'
  andBtn.textContent = d.andLogic

  const orBtn = document.createElement('button')
  orBtn.type = 'button'
  orBtn.className = 'dsb-fb-logic-btn'
  orBtn.textContent = d.orLogic

  const syncLogic = (): void => {
    andBtn.setAttribute('aria-pressed', String(logic === 'and'))
    orBtn.setAttribute('aria-pressed', String(logic === 'or'))
  }
  andBtn.addEventListener('click', () => {
    logic = 'and'
    syncLogic()
  })
  orBtn.addEventListener('click', () => {
    logic = 'or'
    syncLogic()
  })
  syncLogic()

  logicGroup.append(andBtn, orBtn)
  head.append(title, logicGroup)

  // 2. Local Value Filters summary banner (DBX DataGridLocalFilterSummary parity)
  const localBox = document.createElement('div')
  localBox.className = 'dsb-fb-local'

  const renderLocalSummary = (): void => {
    if (localFilters.length === 0) {
      localBox.hidden = true
      localBox.replaceChildren()
      return
    }
    localBox.hidden = false
    const localHead = document.createElement('div')
    localHead.className = 'dsb-fb-local-head'

    const localLabel = document.createElement('span')
    localLabel.className = 'dsb-fb-local-title'
    localLabel.textContent = `${d.localValueFilters} (${String(localFilters.length)})`

    const clearAllLocal = document.createElement('button')
    clearAllLocal.type = 'button'
    clearAllLocal.className = 'dsb-link-btn'
    clearAllLocal.textContent = d.clearAll
    clearAllLocal.addEventListener('click', () => {
      localFilters = []
      renderLocalSummary()
      options.onClearAllValueFilters()
    })

    localHead.append(localLabel, clearAllLocal)

    const chipList = document.createElement('div')
    chipList.className = 'dsb-fb-local-chips'
    for (const vf of localFilters) {
      const colName = columns[vf.index] ?? '?'
      const chip = document.createElement('span')
      chip.className = 'dsb-filter-chip dsb-filter-chip-value'

      const editBtn = document.createElement('button')
      editBtn.type = 'button'
      editBtn.className = 'dsb-chip-main'
      editBtn.textContent = `${colName}: ${formatValueListPreview(vf.values ?? [])}`
      editBtn.title = d.openValueFilter + ': ' + colName
      editBtn.addEventListener('click', () => { options.onEditValueFilter(vf.index) })

      const removeBtn = document.createElement('button')
      removeBtn.type = 'button'
      removeBtn.className = 'dsb-chip-remove'
      removeBtn.textContent = '×'
      removeBtn.setAttribute('aria-label', d.clearColumnFilter + ' ' + colName)
      removeBtn.addEventListener('click', () => {
        localFilters = localFilters.filter(item => item.index !== vf.index)
        renderLocalSummary()
        options.onClearValueFilter(vf.index)
      })

      chip.append(editBtn, removeBtn)
      chipList.append(chip)
    }

    localBox.replaceChildren(localHead, chipList)
  }

  // 3. Rules list
  const rulesContainer = document.createElement('div')
  rulesContainer.className = 'dsb-fb-rules'

  let focusTarget: HTMLInputElement | HTMLSelectElement | null = null

  const commitApply = (): void => {
    const valid: Omit<ColumnFilter, 'id'>[] = []
    for (const draft of drafts) {
      const needsVal = operatorNeedsValue(draft.operator)
      const trimmed = draft.value.trim()
      const trimmedTo = draft.valueTo.trim()
      if (needsVal && trimmed.length === 0) continue
      valid.push({
        index: draft.index,
        operator: draft.operator,
        ...(needsVal ? { value: trimmed } : {}),
        ...(draft.operator === 'between' && trimmedTo.length > 0 ? { valueTo: trimmedTo } : {}),
        ...(draft.enabled ? {} : { enabled: false }),
      })
    }
    options.onApply(valid, logic)
  }

  const renderRules = (focusLast = false): void => {
    rulesContainer.replaceChildren()
    focusTarget = null

    drafts.forEach((draft, rowIndex) => {
      const row = document.createElement('div')
      row.className = 'dsb-fb-row'
      if (!draft.enabled) row.dataset.disabled = 'true'

      // Enable / disable toggle
      const toggleBtn = document.createElement('input')
      toggleBtn.type = 'checkbox'
      toggleBtn.className = 'dsb-vf-cb dsb-fb-enable'
      toggleBtn.checked = draft.enabled
      toggleBtn.title = d.toggleRule
      toggleBtn.setAttribute('aria-label', d.toggleRule)
      toggleBtn.addEventListener('change', () => {
        draft.enabled = toggleBtn.checked
        if (draft.enabled) delete row.dataset.disabled
        else row.dataset.disabled = 'true'
      })

      // Column selector
      const colSelect = document.createElement('select')
      colSelect.className = 'dsb-fb-select dsb-fb-col'
      colSelect.setAttribute('aria-label', d.columnName)
      columns.forEach((name, colIdx) => {
        const opt = document.createElement('option')
        opt.value = String(colIdx)
        opt.textContent = name
        if (colIdx === draft.index) opt.selected = true
        colSelect.append(opt)
      })
      colSelect.addEventListener('change', () => {
        draft.index = Number(colSelect.value)
      })

      // Operator selector
      const opSelect = document.createElement('select')
      opSelect.className = 'dsb-fb-select dsb-fb-op'
      opSelect.setAttribute('aria-label', d.filterOperator)
      for (const op of FILTER_OPERATORS) {
        const opt = document.createElement('option')
        opt.value = op.value
        opt.textContent = d[op.key]
        if (op.value === draft.operator) opt.selected = true
        opSelect.append(opt)
      }

      // Value editor
      const valWrap = document.createElement('div')
      valWrap.className = 'dsb-fb-val-wrap'

      const valInput = document.createElement('input')
      valInput.type = 'text'
      valInput.className = 'dsb-fb-input'
      valInput.placeholder = d.filterValue
      valInput.value = draft.value
      valInput.setAttribute('aria-label', d.filterValue)
      valInput.addEventListener('input', () => { draft.value = valInput.value })

      const rangeSep = document.createElement('span')
      rangeSep.className = 'dsb-fb-range-sep'
      rangeSep.textContent = '—'

      const valToInput = document.createElement('input')
      valToInput.type = 'text'
      valToInput.className = 'dsb-fb-input'
      valToInput.placeholder = d.filterValueTo
      valToInput.value = draft.valueTo
      valToInput.setAttribute('aria-label', d.filterValueTo)
      valToInput.addEventListener('input', () => { draft.valueTo = valToInput.value })

      const onEnter = (event: KeyboardEvent): void => {
        if (event.key !== 'Enter') return
        event.preventDefault()
        commitApply()
      }
      valInput.addEventListener('keydown', onEnter)
      valToInput.addEventListener('keydown', onEnter)

      const syncValInputs = (): void => {
        const needsVal = operatorNeedsValue(draft.operator)
        const isBetween = draft.operator === 'between'
        valWrap.hidden = !needsVal
        rangeSep.hidden = !isBetween
        valToInput.hidden = !isBetween
      }
      syncValInputs()

      opSelect.addEventListener('change', () => {
        draft.operator = opSelect.value as FilterOperator
        syncValInputs()
        if (operatorNeedsValue(draft.operator)) valInput.focus()
      })

      valWrap.append(valInput, rangeSep, valToInput)

      // Remove row button
      const removeBtn = document.createElement('button')
      removeBtn.type = 'button'
      removeBtn.className = 'dsb-fb-remove'
      removeBtn.textContent = '×'
      removeBtn.title = d.removeCondition
      removeBtn.setAttribute('aria-label', d.removeCondition)
      removeBtn.addEventListener('click', () => {
        drafts.splice(rowIndex, 1)
        renderRules()
      })

      row.append(toggleBtn, colSelect, opSelect, valWrap, removeBtn)
      rulesContainer.append(row)

      const shouldPickFocus = focusLast
        ? rowIndex === drafts.length - 1
        : options.seedColumnIndex !== undefined
          ? rowIndex === drafts.length - 1
          : rowIndex === 0
      if (shouldPickFocus) {
        focusTarget = operatorNeedsValue(draft.operator) ? valInput : colSelect
      }
    })
  }

  // 4. Footer: + Add condition & Reset (left) | Cancel & Apply (right)
  const footer = document.createElement('div')
  footer.className = 'dsb-fb-footer'

  const leftBtns = document.createElement('div')
  leftBtns.className = 'dsb-fb-footer-left'

  const addBtn = document.createElement('button')
  addBtn.type = 'button'
  addBtn.className = 'dsb-vf-btn dsb-vf-btn-secondary'
  addBtn.textContent = d.addCondition
  addBtn.disabled = columns.length === 0
  addBtn.addEventListener('click', () => {
    drafts.push({ index: 0, operator: 'contains', value: '', valueTo: '', enabled: true })
    renderRules(true)
    focusTarget?.focus()
  })

  const resetBtn = document.createElement('button')
  resetBtn.type = 'button'
  resetBtn.className = 'dsb-vf-btn dsb-vf-btn-ghost'
  resetBtn.textContent = d.resetConditions
  resetBtn.addEventListener('click', () => {
    options.onApply([], 'and')
  })

  leftBtns.append(addBtn, resetBtn)

  const rightBtns = document.createElement('div')
  rightBtns.className = 'dsb-fb-footer-right'

  const cancelBtn = document.createElement('button')
  cancelBtn.type = 'button'
  cancelBtn.className = 'dsb-vf-btn dsb-vf-btn-secondary'
  cancelBtn.textContent = d.cancel
  cancelBtn.addEventListener('click', () => { options.onCancel() })

  const applyBtn = document.createElement('button')
  applyBtn.type = 'button'
  applyBtn.className = 'dsb-vf-btn dsb-vf-btn-primary'
  applyBtn.textContent = d.filterApply
  applyBtn.addEventListener('click', commitApply)

  rightBtns.append(cancelBtn, applyBtn)
  footer.append(leftBtns, rightBtns)

  renderLocalSummary()
  renderRules()
  root.append(head, localBox, rulesContainer, footer)

  return {
    element: root,
    focusFirst: () => { focusTarget?.focus() },
  }
}
