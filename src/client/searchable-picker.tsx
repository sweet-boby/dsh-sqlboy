import { useId, useRef, useState } from 'react'

/** Visual tone applied to a picker option category. */
export type PickerTone = 'db' | 'dms' | 'sls'

/** One selectable item inside {@link SearchablePicker}. */
export interface PickerOption {
  readonly value: string
  readonly label: string
  readonly detail?: string
  readonly group?: string
  readonly groupLabel?: string
  readonly badge?: string
  readonly envBadge?: string
  readonly tone?: PickerTone
  readonly showOnlyWithoutSearch?: boolean
}

/** Optional extra category tab (e.g. a gateway needing re-authentication before listing items). */
export interface PickerExtraGroup {
  readonly id: string
  readonly label: string
  readonly tone?: PickerTone
  readonly notice?: string
  readonly actionLabel?: string
  onAction?(): void
}

interface Props {
  readonly label: string
  readonly placeholder: string
  readonly searchLabel: string
  readonly noMatches: string
  readonly allLabel?: string
  readonly clearSearchLabel?: string
  readonly extraGroups?: readonly PickerExtraGroup[]
  readonly initialGroup?: string
  readonly items: readonly PickerOption[]
  readonly value: string
  readonly disabled: boolean
  onChange(value: string): void
}

interface GroupMeta {
  readonly id: string
  readonly label: string
  readonly tone?: PickerTone
  readonly count: number
  readonly notice?: string
  readonly actionLabel?: string
  onAction?(): void
}

interface OptionSection {
  readonly id: string
  readonly label: string
  readonly tone?: PickerTone
  readonly items: { readonly option: PickerOption; readonly index: number }[]
}

function fullLabel(item: PickerOption): string {
  return item.detail === undefined ? item.label : `${item.label} · ${item.detail}`
}

function searchText(item: PickerOption): string {
  return [item.label, item.detail, item.badge, item.envBadge, item.groupLabel].filter(Boolean).join(' ').toLowerCase()
}

/** Match a trimmed fragment and optional category group against the option metadata. */
export function filterPickerOptions(
  items: readonly PickerOption[],
  query: string,
  group = 'all',
): readonly PickerOption[] {
  const scoped = group === 'all' ? items : items.filter(item => item.group === group)
  const term = query.trim().toLowerCase()
  return term === ''
    ? scoped
    : scoped.filter(item => !item.showOnlyWithoutSearch && searchText(item).includes(term))
}

function collectGroups(
  items: readonly PickerOption[],
  extraGroups: readonly PickerExtraGroup[] = [],
): readonly GroupMeta[] {
  const map = new Map<string, {
    label: string
    tone?: PickerTone
    count: number
    notice?: string
    actionLabel?: string
    onAction?(): void
  }>()
  for (const item of items) {
    if (item.group === undefined || item.showOnlyWithoutSearch) continue
    const existing = map.get(item.group)
    if (existing !== undefined) {
      existing.count += 1
      continue
    }
    const entry: {
      label: string
      tone?: PickerTone
      count: number
      notice?: string
      actionLabel?: string
      onAction?(): void
    } = {
      label: item.groupLabel ?? item.group,
      count: 1,
    }
    if (item.tone !== undefined) entry.tone = item.tone
    map.set(item.group, entry)
  }
  for (const extra of extraGroups) {
    const existing = map.get(extra.id)
    if (existing !== undefined) {
      if (extra.notice !== undefined) existing.notice = extra.notice
      if (extra.actionLabel !== undefined) existing.actionLabel = extra.actionLabel
      if (extra.onAction !== undefined) existing.onAction = extra.onAction
      continue
    }
    map.set(extra.id, {
      label: extra.label,
      count: 0,
      ...(extra.tone === undefined ? {} : { tone: extra.tone }),
      ...(extra.notice === undefined ? {} : { notice: extra.notice }),
      ...(extra.actionLabel === undefined ? {} : { actionLabel: extra.actionLabel }),
      ...(extra.onAction === undefined ? {} : { onAction: extra.onAction }),
    })
  }
  return Array.from(map.entries(), ([id, meta]) => ({ id, ...meta }))
}

function buildSections(options: readonly PickerOption[]): readonly OptionSection[] {
  const sections: OptionSection[] = []
  const byId = new Map<string, OptionSection>()
  options.forEach((option, index) => {
    const id = option.group ?? '__default__'
    let section = byId.get(id)
    if (section === undefined) {
      section = {
        id,
        label: option.groupLabel ?? id,
        ...(option.tone === undefined ? {} : { tone: option.tone }),
        items: [],
      }
      byId.set(id, section)
      sections.push(section)
    }
    section.items.push({ option, index })
  })
  return sections
}

function CategoryIcon({ tone }: { readonly tone?: PickerTone | undefined }) {
  if (tone === 'dms') {
    return (
      <svg width="12" height="12" viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.35" strokeLinejoin="round">
        <path d="M8 1.9 13 4v4.1c0 3.1-2.1 5.2-5 6.1-2.9-.9-5-3-5-6.1V4l5-2.1z" />
        <path d="M5.8 8.2 7.3 9.7 10.4 6.6" strokeLinecap="round" />
      </svg>
    )
  }
  if (tone === 'sls') {
    return (
      <svg width="12" height="12" viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round">
        <path d="M2.5 4.2h11M2.5 8h7.5M2.5 11.8h9.5" />
      </svg>
    )
  }
  if (tone === 'db') {
    return (
      <svg width="12" height="12" viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.35">
        <ellipse cx="8" cy="3.8" rx="5" ry="2" />
        <path d="M3 3.8v8.4c0 1.1 2.24 2 5 2s5-.9 5-2V3.8" />
        <path d="M3 8c0 1.1 2.24 2 5 2s5-.9 5-2" />
      </svg>
    )
  }
  return null
}

/** Compact target control with optional category tabs, sticky groups, and keyboard navigation. */
export function SearchablePicker({
  label,
  placeholder,
  searchLabel,
  noMatches,
  allLabel,
  clearSearchLabel,
  extraGroups,
  initialGroup,
  items,
  value,
  disabled,
  onChange,
}: Props) {
  const id = useId()
  const panel = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const [query, setQuery] = useState('')
  const [active, setActive] = useState<number | null>(null)
  const [activeGroup, setActiveGroup] = useState(initialGroup ?? 'all')

  const groups = collectGroups(items, extraGroups)
  const hasGroups = groups.length >= 2
  const currentGroup = hasGroups && (activeGroup === 'all' || groups.some(g => g.id === activeGroup)) ? activeGroup : 'all'
  const totalGroupedCount = groups.reduce((sum, g) => sum + g.count, 0)
  const options = filterPickerOptions(items, query, hasGroups ? currentGroup : 'all')
  const showSections = hasGroups && currentGroup === 'all'
  const sections = showSections ? buildSections(options) : null
  const activeGroupMeta = currentGroup === 'all' ? undefined : groups.find(g => g.id === currentGroup)
  const noticeGroups = activeGroupMeta?.notice !== undefined
    ? [activeGroupMeta]
    : options.length === 0 || (showSections && query.trim() === '')
      ? groups.filter(g => g.notice !== undefined && g.count === 0)
      : []

  const renderGroupNotice = (group: GroupMeta) => (
    <div key={'notice-' + group.id} className="dsb-picker-notice" role="status" data-tone={group.tone}>
      <span className="dsb-picker-notice-text">{group.notice}</span>
      {group.onAction !== undefined && group.actionLabel !== undefined ? (
        <button type="button" className="dsb-action dsb-picker-notice-btn"
          onMouseDown={event => { event.preventDefault() }}
          onClick={() => { group.onAction?.() }}>
          {group.actionLabel}
        </button>
      ) : null}
    </div>
  )

  const optionId = (index: number) => id + '-option-' + String(index)
  const selected = items.find(item => item.value === value)
  const triggerLabel = selected?.label ?? placeholder
  const triggerTitle = selected === undefined ? placeholder : fullLabel(selected)

  const choose = (name: string): void => {
    panel.current?.hidePopover()
    trigger.current?.focus({ preventScroll: true })
    if (name !== value) onChange(name)
  }

  const switchGroup = (nextGroup: string): void => {
    setActiveGroup(nextGroup)
    setActive(null)
    if (list.current !== null) list.current.scrollTop = 0
    input.current?.focus({ preventScroll: true })
  }

  const renderOption = (item: PickerOption, index: number) => (
    <div key={item.value} id={optionId(index)} role="option" aria-selected={item.value === value}
      data-active={index === active} className="dsb-db-option" title={fullLabel(item)}
      onMouseDown={event => { event.preventDefault() }} onClick={() => { choose(item.value) }}>
      <span className="dsb-db-option-check" aria-hidden="true">{item.value === value ? '✓' : ''}</span>
      <div className="dsb-db-option-body">
        <div className="dsb-db-option-head">
          <span className="dsb-db-option-label">{item.label}</span>
          {(item.envBadge !== undefined && item.envBadge.length > 0) || (item.badge !== undefined && item.badge.length > 0) ? (
            <span className="dsb-db-option-badges">
              {item.envBadge !== undefined && item.envBadge.length > 0
                ? <span className="dsb-db-env-badge">{item.envBadge}</span>
                : null}
              {item.badge !== undefined && item.badge.length > 0
                ? <span className="dsb-db-badge" data-tone={item.tone}>{item.badge}</span>
                : null}
            </span>
          ) : null}
        </div>
        {item.detail === undefined ? null : (
          <small className="dsb-db-option-detail" data-mono={item.tone === 'db' ? 'true' : undefined}>
            {item.detail}
          </small>
        )}
      </div>
    </div>
  )

  return <div className="dsb-db-picker">
    <button ref={trigger} type="button" className="dsb-select dsb-db-trigger" popoverTarget={id} aria-haspopup="dialog"
      aria-label={label + ': ' + triggerLabel} title={triggerTitle} disabled={disabled}>
      {selected?.tone !== undefined ? (
        <span className="dsb-picker-tone-icon" data-tone={selected.tone}>
          <CategoryIcon tone={selected.tone} />
        </span>
      ) : null}
      <span>{triggerLabel}</span>
      <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><path d="m3 4.5 3 3 3-3" fill="none" stroke="currentColor" strokeLinecap="round" /></svg>
    </button>
    {disabled ? null : <div ref={panel} id={id} popover="auto" role="dialog" aria-label={label}
      className="dsb-db-panel" data-grouped={hasGroups ? 'true' : undefined}
      onToggle={event => {
        if (event.newState === 'open') input.current?.focus({ preventScroll: true })
        else { setQuery(''); setActive(null); setActiveGroup('all') }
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
        const row = container.querySelectorAll<HTMLElement>('[role="option"]')[next]
        if (row === undefined) return
        const bounds = container.getBoundingClientRect()
        const item = row.getBoundingClientRect()
        if (item.top < bounds.top) container.scrollTop -= bounds.top - item.top
        else if (item.bottom > bounds.bottom) container.scrollTop += item.bottom - bounds.bottom
      }}>
      <div className="dsb-db-search-wrap">
        <svg className="dsb-db-search-icon" width="13" height="13" viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
          <circle cx="7" cy="7" r="4.5" />
          <path d="m10.5 10.5 3 3" />
        </svg>
        <input ref={input} className="dsb-db-search" type="text" role="combobox" aria-expanded="true" aria-autocomplete="list"
          aria-controls={id + '-list'} aria-activedescendant={active !== null && options[active] !== undefined ? optionId(active) : undefined}
          aria-label={searchLabel} placeholder={searchLabel} autoComplete="off" spellCheck={false} value={query}
          onChange={event => {
            const search = event.currentTarget.value
            setQuery(search)
            setActive(search.trim() === '' ? null : 0)
            if (list.current !== null) list.current.scrollTop = 0
          }} />
        {query.length > 0 ? (
          <button type="button" className="dsb-db-search-clear" aria-label={clearSearchLabel ?? 'Clear'}
            onMouseDown={event => { event.preventDefault() }}
            onClick={() => {
              setQuery('')
              setActive(null)
              if (list.current !== null) list.current.scrollTop = 0
              input.current?.focus({ preventScroll: true })
            }}>×</button>
        ) : null}
      </div>
      {hasGroups ? (
        <div className="dsb-picker-tabs" role="tablist" aria-label={label}>
          <button type="button" role="tab" className="dsb-picker-tab" aria-selected={currentGroup === 'all'}
            onMouseDown={event => { event.preventDefault() }}
            onClick={() => { switchGroup('all') }}>
            <span>{allLabel ?? 'All'}</span>
            <span className="dsb-picker-tab-count">{totalGroupedCount}</span>
          </button>
          {groups.map(group => (
            <button key={group.id} type="button" role="tab" className="dsb-picker-tab"
              aria-selected={currentGroup === group.id} data-tone={group.tone}
              onMouseDown={event => { event.preventDefault() }}
              onClick={() => { switchGroup(group.id) }}>
              <span className="dsb-picker-tone-icon" data-tone={group.tone}>
                <CategoryIcon tone={group.tone} />
              </span>
              <span>{group.label}</span>
              <span className="dsb-picker-tab-count" data-warn={group.notice !== undefined && group.count === 0 ? 'true' : undefined}>
                {group.notice !== undefined && group.count === 0 ? '!' : group.count}
              </span>
            </button>
          ))}
        </div>
      ) : null}
      <div ref={list} id={id + '-list'} role="listbox" aria-label={label} className="dsb-db-list">
        {sections !== null
          ? sections.map(section => (
            <div key={section.id} className="dsb-db-group" role="presentation">
              <div className="dsb-db-group-head" role="presentation" data-tone={section.tone}>
                <span className="dsb-picker-tone-icon" data-tone={section.tone}>
                  <CategoryIcon tone={section.tone} />
                </span>
                <span>{section.label}</span>
                <span className="dsb-db-group-count">{section.items.length}</span>
              </div>
              {section.items.map(({ option, index }) => renderOption(option, index))}
            </div>
          ))
          : options.map((item, index) => renderOption(item, index))}
      </div>
      {noticeGroups.map(group => renderGroupNotice(group))}
      {options.length === 0 && noticeGroups.length === 0 ? <div className="dsb-db-empty" role="status">{noMatches}</div> : null}
    </div>}
  </div>
}
