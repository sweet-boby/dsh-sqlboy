/**
 * Unified segmented control primitive supporting both pressed-toggle groups
 * and accessible tablists.
 *
 * @module dsh-sqlboy/client/ui/segmented-control
 */

import type { ReactNode } from 'react'
import { cn } from './cn.js'

/** One selectable segment inside {@link SegmentedControl}. */
export interface SegmentedOption<T extends string> {
  readonly value: T
  readonly label: string
  readonly icon?: ReactNode
  readonly count?: number | string
  readonly warn?: boolean
  readonly tone?: 'db' | 'dms' | 'sls'
  readonly disabled?: boolean
}

/** Props for {@link SegmentedControl}. */
export interface SegmentedControlProps<T extends string> {
  readonly options: readonly SegmentedOption<T>[]
  readonly value: T
  readonly onValueChange: (value: T) => void
  readonly ariaLabel: string
  readonly mode?: 'toggle' | 'tabs'
  readonly size?: 'xs' | 'sm'
  readonly fullWidth?: boolean
  readonly className?: string
  readonly itemDataAttr?: 'view'
}

/** Compact recessed track switching between mutually exclusive views, modes, or filters. */
export function SegmentedControl<T extends string>({
  options,
  value,
  onValueChange,
  ariaLabel,
  mode = 'toggle',
  size = 'sm',
  fullWidth = false,
  className,
  itemDataAttr,
}: SegmentedControlProps<T>) {
  const isTabs = mode === 'tabs'
  return (
    <div
      className={cn('dsb-ui-seg', className)}
      role={isTabs ? 'tablist' : 'group'}
      aria-label={ariaLabel}
      data-size={size}
      data-full={fullWidth ? 'true' : undefined}
    >
      {options.map(option => {
        const active = option.value === value
        return (
          <button
            key={option.value}
            type="button"
            className="dsb-ui-seg-item"
            {...(isTabs ? { role: 'tab', 'aria-selected': active } : { 'aria-pressed': active })}
            {...(itemDataAttr === 'view' ? { 'data-view': option.value } : {})}
            {...(option.tone === undefined ? {} : { 'data-tone': option.tone })}
            data-active={active ? 'true' : undefined}
            disabled={option.disabled}
            onMouseDown={isTabs ? event => { event.preventDefault() } : undefined}
            onClick={() => { onValueChange(option.value) }}
          >
            {option.icon}
            <span className="dsb-ui-seg-label">{option.label}</span>
            {option.count !== undefined ? (
              <span
                className="dsb-ui-seg-count"
                data-warn={option.warn ? 'true' : undefined}
              >
                {option.count}
              </span>
            ) : null}
          </button>
        )
      })}
    </div>
  )
}
