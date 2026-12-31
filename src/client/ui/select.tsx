/**
 * Accessible custom select dropdown built on `@radix-ui/react-select`.
 *
 * Maps empty-string option values internally to a sentinel so callers can
 * safely pass `""` without triggering Radix's non-empty item constraint.
 *
 * @module dsh-sqlboy/client/ui/select
 */

import * as SelectPrimitive from '@radix-ui/react-select'
import { cn } from './cn.js'
import { Check, ChevronDown, ICON_STROKE } from './icons.js'

const EMPTY_VALUE_SENTINEL = '__dsb_select_empty__'

function encodeValue(value: string): string {
  return value === '' ? EMPTY_VALUE_SENTINEL : value
}

function decodeValue(value: string): string {
  return value === EMPTY_VALUE_SENTINEL ? '' : value
}

/** One selectable option inside {@link Select}. */
export interface SelectOption {
  readonly value: string
  readonly label: string
  readonly description?: string
  readonly disabled?: boolean
}

/** Props for {@link Select}. */
export interface SelectProps {
  readonly id?: string
  readonly value: string
  readonly onValueChange: (value: string) => void
  readonly options: readonly SelectOption[]
  readonly placeholder?: string
  readonly ariaLabel?: string
  readonly disabled?: boolean
  readonly size?: 'sm' | 'md'
  readonly align?: 'start' | 'center' | 'end'
  readonly className?: string
  readonly triggerClassName?: string
  readonly contentClassName?: string
}

/** Custom select dropdown replacing native `<select>` elements across the plugin. */
export function Select({
  id,
  value,
  onValueChange,
  options,
  placeholder,
  ariaLabel,
  disabled = false,
  size = 'md',
  align = 'start',
  className,
  triggerClassName,
  contentClassName,
}: SelectProps) {
  const hasMatch = options.some(option => option.value === value)
  const rootValue = hasMatch ? encodeValue(value) : undefined
  const selectedLabel = hasMatch ? options.find(option => option.value === value)?.label : undefined

  return (
    <SelectPrimitive.Root
      {...(rootValue === undefined ? {} : { value: rootValue })}
      disabled={disabled}
      onValueChange={next => { onValueChange(decodeValue(next)) }}
    >
      <SelectPrimitive.Trigger
        id={id}
        className={cn('dsb-ui-select-trigger', className, triggerClassName)}
        data-size={size}
        aria-label={ariaLabel}
      >
        <span className="dsb-ui-select-value">
          <SelectPrimitive.Value placeholder={placeholder}>
            {selectedLabel}
          </SelectPrimitive.Value>
        </span>
        <SelectPrimitive.Icon className="dsb-ui-select-icon">
          <ChevronDown size={13} strokeWidth={ICON_STROKE} aria-hidden="true" />
        </SelectPrimitive.Icon>
      </SelectPrimitive.Trigger>
      <SelectPrimitive.Portal>
        <div className="dsb-root" data-dsb-portal="select">
          <SelectPrimitive.Content
            className={cn('dsb-ui-select-content', contentClassName)}
            position="popper"
            sideOffset={4}
            collisionPadding={8}
            align={align}
          >
            <SelectPrimitive.Viewport className="dsb-ui-select-viewport">
              {options.map(option => (
                <SelectPrimitive.Item
                  key={option.value === '' ? EMPTY_VALUE_SENTINEL : option.value}
                  value={encodeValue(option.value)}
                  disabled={option.disabled}
                  className="dsb-ui-select-item"
                >
                  <SelectPrimitive.ItemIndicator className="dsb-ui-select-check">
                    <Check size={12} strokeWidth={2.2} aria-hidden="true" />
                  </SelectPrimitive.ItemIndicator>
                  <div className="dsb-ui-select-item-body">
                    <SelectPrimitive.ItemText>{option.label}</SelectPrimitive.ItemText>
                    {option.description !== undefined && option.description.length > 0 ? (
                      <span className="dsb-ui-select-item-desc">{option.description}</span>
                    ) : null}
                  </div>
                </SelectPrimitive.Item>
              ))}
            </SelectPrimitive.Viewport>
          </SelectPrimitive.Content>
        </div>
      </SelectPrimitive.Portal>
    </SelectPrimitive.Root>
  )
}
