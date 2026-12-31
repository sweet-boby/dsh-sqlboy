/**
 * DBX-style multi-rule Filter Builder built on `src/client/ui/` primitives
 * (Radix Select, Radix Checkbox, SegmentedControl, TextInput, and Button).
 *
 * @module dsh-sqlboy/client/grid-filter-builder
 */

import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { FILTER_OPERATORS, type Copy } from './grid-header.js'
import type { ColumnFilter, FilterLogic, FilterOperator } from './grid-view.js'
import {
  Button,
  Checkbox,
  ICON_STROKE,
  IconButton,
  Plus,
  SegmentedControl,
  Select,
  TextInput,
  X,
} from './ui/index.js'

/** Editable draft representation of one condition rule inside the builder. */
interface DraftRule {
  readonly id: number
  readonly index: number
  readonly operator: FilterOperator
  readonly value: string
  readonly valueTo: string
  readonly enabled: boolean
}

/** Options supplied to {@link buildFilterBuilderPopover} and {@link FilterBuilderView}. */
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

/** Return handle for focusing the builder's first editable input and disposing its React root. */
export interface FilterBuilderHandle {
  readonly element: HTMLElement
  readonly focusFirst: () => void
  readonly dispose: () => void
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

/** Pure React multi-rule filter builder view (SSR-safe). */
export function FilterBuilderView(options: FilterBuilderOptions) {
  const { columns, copy: d } = options
  const [logic, setLogic] = useState<FilterLogic>(options.logic)
  const [localFilters, setLocalFilters] = useState<readonly ColumnFilter[]>(() => [...options.valueFilters])
  const [nextId, setNextId] = useState(() => options.conditionFilters.length + 2)
  const [drafts, setDrafts] = useState<readonly DraftRule[]>(() => {
    const initial: DraftRule[] = options.conditionFilters.map((rule, idx) => ({
      id: idx + 1,
      index: rule.index,
      operator: rule.operator,
      value: rule.value ?? '',
      valueTo: rule.valueTo ?? '',
      enabled: rule.enabled !== false,
    }))
    if (options.seedColumnIndex !== undefined) {
      initial.push({
        id: initial.length + 1,
        index: options.seedColumnIndex,
        operator: 'eq',
        value: '',
        valueTo: '',
        enabled: true,
      })
    } else if (initial.length === 0 && columns.length > 0) {
      initial.push({
        id: 1,
        index: 0,
        operator: 'contains',
        value: '',
        valueTo: '',
        enabled: true,
      })
    }
    return initial
  })

  const updateDraft = (id: number, patch: Partial<Omit<DraftRule, 'id'>>): void => {
    setDrafts(prev => prev.map(item => item.id === id ? { ...item, ...patch } : item))
  }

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

  const columnOptions = columns.map((name, idx) => ({ value: String(idx), label: name }))
  const operatorOptions = FILTER_OPERATORS.map(op => ({ value: op.value, label: d[op.key] }))

  return (
    <div className="dsb-fb">
      <div className="dsb-fb-head">
        <span className="dsb-fb-title">{d.filterBuilderTitle}</span>
        <SegmentedControl<FilterLogic>
          size="xs"
          ariaLabel={d.filterLogicHint}
          value={logic}
          onValueChange={setLogic}
          options={[
            { value: 'and', label: d.andLogic },
            { value: 'or', label: d.orLogic },
          ]}
        />
      </div>

      {localFilters.length > 0 ? (
        <div className="dsb-fb-local">
          <div className="dsb-fb-local-head">
            <span className="dsb-fb-local-title">{d.localValueFilters}</span>
            <button
              type="button"
              className="dsb-link-btn"
              onClick={() => {
                options.onClearAllValueFilters()
                setLocalFilters([])
              }}
            >
              {d.clearAll}
            </button>
          </div>
          <div className="dsb-fb-local-chips">
            {localFilters.map(filter => {
              const colName = columns[filter.index] ?? 'column_' + String(filter.index + 1)
              const preview = formatValueListPreview(filter.values ?? [])
              return (
                <div key={filter.index} className="dsb-filter-chip dsb-filter-chip-value">
                  <button
                    type="button"
                    className="dsb-chip-main"
                    onClick={() => { options.onEditValueFilter(filter.index) }}
                  >
                    {`${colName}: ${preview}`}
                  </button>
                  <button
                    type="button"
                    className="dsb-chip-remove"
                    aria-label={d.clearColumnFilter}
                    onClick={() => {
                      options.onClearValueFilter(filter.index)
                      setLocalFilters(prev => prev.filter(item => item.index !== filter.index))
                    }}
                  >
                    <X size={11} strokeWidth={2} aria-hidden="true" />
                  </button>
                </div>
              )
            })}
          </div>
        </div>
      ) : null}

      <div className="dsb-fb-rules">
        {drafts.length === 0 ? (
          <div className="dsb-vf-empty">{d.noRows}</div>
        ) : drafts.map(draft => {
          const needsVal = operatorNeedsValue(draft.operator)
          const isBetween = draft.operator === 'between'
          return (
            <div
              key={draft.id}
              className="dsb-fb-row"
              data-disabled={draft.enabled ? undefined : 'true'}
            >
              <Checkbox
                checked={draft.enabled}
                ariaLabel={d.toggleRule}
                onCheckedChange={checked => { updateDraft(draft.id, { enabled: checked }) }}
              />
              <Select
                size="sm"
                ariaLabel={d.columnName}
                value={String(draft.index)}
                className="dsb-fb-col-select"
                options={columnOptions}
                onValueChange={next => { updateDraft(draft.id, { index: Number(next) }) }}
              />
              <Select
                size="sm"
                ariaLabel={d.filterOperator}
                value={draft.operator}
                className="dsb-fb-op-select"
                options={operatorOptions}
                onValueChange={next => {
                  updateDraft(draft.id, { operator: next as FilterOperator })
                }}
              />
              {needsVal ? (
                <div className="dsb-fb-val-wrap">
                  <TextInput
                    className="dsb-fb-val-input"
                    placeholder={d.filterValue}
                    aria-label={d.filterValue}
                    value={draft.value}
                    onKeyDown={event => {
                      if (event.key === 'Enter') {
                        event.preventDefault()
                        commitApply()
                      }
                    }}
                    onChange={event => { updateDraft(draft.id, { value: event.currentTarget.value }) }}
                  />
                  {isBetween ? (
                    <>
                      <span className="dsb-fb-range-sep">—</span>
                      <TextInput
                        className="dsb-fb-val-input"
                        placeholder={d.filterValueTo}
                        aria-label={d.filterValueTo}
                        value={draft.valueTo}
                        onKeyDown={event => {
                          if (event.key === 'Enter') {
                            event.preventDefault()
                            commitApply()
                          }
                        }}
                        onChange={event => { updateDraft(draft.id, { valueTo: event.currentTarget.value }) }}
                      />
                    </>
                  ) : null}
                </div>
              ) : null}
              <IconButton
                variant="danger"
                size="xs"
                label={d.removeCondition}
                onClick={() => { setDrafts(prev => prev.filter(item => item.id !== draft.id)) }}
              >
                <X size={13} strokeWidth={ICON_STROKE} aria-hidden="true" />
              </IconButton>
            </div>
          )
        })}
      </div>

      <div className="dsb-fb-footer">
        <div className="dsb-fb-footer-left">
          <Button
            variant="secondary"
            size="sm"
            disabled={columns.length === 0}
            icon={<Plus size={12.5} strokeWidth={ICON_STROKE} aria-hidden="true" />}
            onClick={() => {
              const id = nextId
              setNextId(prev => prev + 1)
              setDrafts(prev => [...prev, {
                id,
                index: options.seedColumnIndex ?? 0,
                operator: 'contains',
                value: '',
                valueTo: '',
                enabled: true,
              }])
            }}
          >
            {d.addCondition.replace(/^\+\s*/u, '')}
          </Button>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              setDrafts([])
              setLogic('and')
            }}
          >
            {d.resetConditions}
          </Button>
        </div>
        <div className="dsb-fb-footer-right">
          <Button variant="secondary" size="sm" onClick={options.onCancel}>
            {d.cancel}
          </Button>
          <Button variant="primary" size="sm" onClick={commitApply}>
            {d.filterApply}
          </Button>
        </div>
      </div>
    </div>
  )
}

/**
 * Mount the React Filter Builder inside a detached container for {@link Popover}.
 * @param options - columns, current filters, logic, copy, and callbacks.
 * @returns root element, focus helper, and React root disposer.
 */
export function buildFilterBuilderPopover(options: FilterBuilderOptions): FilterBuilderHandle {
  const element = document.createElement('div')
  const root = createRoot(element)
  root.render(<FilterBuilderView {...options} />)
  let disposed = false
  return {
    element,
    focusFirst: () => {
      window.requestAnimationFrame(() => {
        if (disposed) return
        const input = element.querySelector<HTMLInputElement>('.dsb-fb-val-input')
        input?.focus({ preventScroll: true })
      })
    },
    dispose: () => {
      if (disposed) return
      disposed = true
      root.unmount()
    },
  }
}
