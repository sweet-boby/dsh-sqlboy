import { useId, useRef, useState } from 'react'
import type { GridCopy } from './grid.js'

interface Props {
  readonly copy: Pick<GridCopy['dictionary'], 'database' | 'defaultDatabase' | 'loadingDatabases' | 'searchDatabases' | 'noMatchingDatabases'>
  readonly databases: readonly string[]
  readonly value: string
  readonly loading: boolean
  readonly disabled: boolean
  onChange(value: string): void
}

/** Match a trimmed, case-insensitive fragment without changing the database names. */
export function filterDatabases(databases: readonly string[], query: string): readonly string[] {
  const term = query.trim().toLowerCase()
  return term === '' ? databases : databases.filter(name => name.toLowerCase().includes(term))
}

/** A compact database control with a searchable, keyboard-selectable list. */
export function DatabasePicker({ copy: d, databases, value, loading, disabled, onChange }: Props) {
  const id = useId()
  const panel = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const [query, setQuery] = useState('')
  const [active, setActive] = useState<number | null>(null)
  const names = filterDatabases(databases, query)
  const options = query.trim() === '' ? ['', ...names] : names
  const optionId = (index: number) => id + '-option-' + String(index)
  const label = loading ? d.loadingDatabases : value || d.defaultDatabase
  const choose = (name: string): void => {
    panel.current?.hidePopover()
    trigger.current?.focus({ preventScroll: true })
    if (name !== value) onChange(name)
  }
  return <div className="dsb-db-picker">
    <button ref={trigger} type="button" className="dsb-select dsb-db-trigger" popoverTarget={id} aria-haspopup="dialog"
      aria-label={d.database + ': ' + label} title={label} disabled={disabled}>
      <span>{label}</span>
      <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><path d="m3 4.5 3 3 3-3" fill="none" stroke="currentColor" strokeLinecap="round" /></svg>
    </button>
    {disabled ? null : <div ref={panel} id={id} popover="auto" role="dialog" aria-label={d.database} className="dsb-db-panel"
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
          const name = active === null ? undefined : options[active]
          if (name !== undefined) choose(name)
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
        aria-label={d.searchDatabases} placeholder={d.searchDatabases} autoComplete="off" spellCheck={false} value={query}
        onChange={event => {
          const search = event.currentTarget.value
          setQuery(search)
          setActive(search.trim() === '' ? null : 0)
          if (list.current !== null) list.current.scrollTop = 0
        }} />
      <div ref={list} id={id + '-list'} role="listbox" aria-label={d.database} className="dsb-db-list">
        {options.map((name, index) => <div key={name} id={optionId(index)} role="option" aria-selected={name === value}
          data-active={index === active} className="dsb-db-option" title={name || d.defaultDatabase}
          onMouseDown={event => { event.preventDefault() }} onClick={() => { choose(name) }}>
          <span aria-hidden="true">{name === value ? '✓' : ''}</span>{name || d.defaultDatabase}
        </div>)}
      </div>
      {options.length === 0 ? <div className="dsb-db-empty" role="status">{d.noMatchingDatabases}</div> : null}
    </div>}
  </div>
}
