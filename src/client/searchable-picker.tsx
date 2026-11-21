import { useId, useRef, useState } from 'react'

interface PickerOption {
  readonly value: string
  readonly label: string
  readonly detail?: string
  readonly showOnlyWithoutSearch?: boolean
}

interface Props {
  readonly label: string
  readonly placeholder: string
  readonly searchLabel: string
  readonly noMatches: string
  readonly items: readonly PickerOption[]
  readonly value: string
  readonly disabled: boolean
  onChange(value: string): void
}

function fullLabel(item: PickerOption): string {
  return item.detail === undefined ? item.label : `${item.label} · ${item.detail}`
}

/** Match a trimmed fragment against the displayed name and optional endpoint. */
export function filterPickerOptions(items: readonly PickerOption[], query: string): readonly PickerOption[] {
  const term = query.trim().toLowerCase()
  return term === '' ? items : items.filter(item => !item.showOnlyWithoutSearch && fullLabel(item).toLowerCase().includes(term))
}

/** Compact target control with a searchable, keyboard-selectable list. */
export function SearchablePicker({ label, placeholder, searchLabel, noMatches, items, value, disabled, onChange }: Props) {
  const id = useId()
  const panel = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const [query, setQuery] = useState('')
  const [active, setActive] = useState<number | null>(null)
  const options = filterPickerOptions(items, query)
  const optionId = (index: number) => id + '-option-' + String(index)
  const selected = items.find(item => item.value === value)
  const triggerLabel = selected?.label ?? placeholder
  const triggerTitle = selected === undefined ? placeholder : fullLabel(selected)
  const choose = (name: string): void => {
    panel.current?.hidePopover()
    trigger.current?.focus({ preventScroll: true })
    if (name !== value) onChange(name)
  }
  return <div className="dsb-db-picker">
    <button ref={trigger} type="button" className="dsb-select dsb-db-trigger" popoverTarget={id} aria-haspopup="dialog"
      aria-label={label + ': ' + triggerLabel} title={triggerTitle} disabled={disabled}>
      <span>{triggerLabel}</span>
      <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><path d="m3 4.5 3 3 3-3" fill="none" stroke="currentColor" strokeLinecap="round" /></svg>
    </button>
    {disabled ? null : <div ref={panel} id={id} popover="auto" role="dialog" aria-label={label} className="dsb-db-panel"
      onToggle={event => {
        if (event.newState === 'open') input.current?.focus({ preventScroll: true })
        else { setQuery(''); setActive(null) }
      }}
      onKeyDown={event => {
        // The outer toolbar's run shortcut must never execute SQL from the picker.
        event.stopPropagation()
        if (event.nativeEvent.isComposing) return
        if (event.key === 'Escape') {
          event.preventDefault()
          panel.current?.hidePopover()
          trigger.current?.focus({ preventScroll: true })
          return
        }
        if (event.key === 'Tab') {
          panel.current?.hidePopover()
          trigger.current?.focus({ preventScroll: true })
          return
        }
        if (event.key === 'Enter') {
          event.preventDefault()
          if (event.metaKey || event.ctrlKey) return
          const item = active === null ? undefined : options[active]
          if (item !== undefined) choose(item.value)
          return
        }
        if (options.length === 0 || (event.key !== 'ArrowDown' && event.key !== 'ArrowUp')) return
        event.preventDefault()
        const next = active === null ? (event.key === 'ArrowDown' ? 0 : options.length - 1)
          : Math.max(0, Math.min(options.length - 1, active + (event.key === 'ArrowDown' ? 1 : -1)))
        setActive(next)
        const container = list.current
        if (container === null) return
        const row = container.children.item(next)
        if (row === null) return
        const bounds = container.getBoundingClientRect()
        const item = row.getBoundingClientRect()
        if (item.top < bounds.top) container.scrollTop -= bounds.top - item.top
        else if (item.bottom > bounds.bottom) container.scrollTop += item.bottom - bounds.bottom
      }}>
      <input ref={input} className="dsb-db-search" type="text" role="combobox" aria-expanded="true" aria-autocomplete="list"
        aria-controls={id + '-list'} aria-activedescendant={active !== null && options[active] !== undefined ? optionId(active) : undefined}
        aria-label={searchLabel} placeholder={searchLabel} autoComplete="off" spellCheck={false} value={query}
        onChange={event => {
          const search = event.currentTarget.value
          setQuery(search)
          setActive(search.trim() === '' ? null : 0)
          if (list.current !== null) list.current.scrollTop = 0
        }} />
      <div ref={list} id={id + '-list'} role="listbox" aria-label={label} className="dsb-db-list">
        {options.map((item, index) => <div key={item.value} id={optionId(index)} role="option" aria-selected={item.value === value}
          data-active={index === active} className="dsb-db-option" title={fullLabel(item)}
          onMouseDown={event => { event.preventDefault() }} onClick={() => { choose(item.value) }}>
          <span aria-hidden="true">{item.value === value ? '✓' : ''}</span>
          <div>{item.label}{item.detail === undefined ? null : <small>{item.detail}</small>}</div>
        </div>)}
      </div>
      {options.length === 0 ? <div className="dsb-db-empty" role="status">{noMatches}</div> : null}
    </div>}
  </div>
}
