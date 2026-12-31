/**
 * Accessible custom checkbox built on `@radix-ui/react-checkbox`.
 *
 * @module dsh-sqlboy/client/ui/checkbox
 */

import * as CheckboxPrimitive from '@radix-ui/react-checkbox'
import { cn } from './cn.js'
import { Check } from './icons.js'

/** Props for {@link Checkbox}. */
export interface CheckboxProps {
  readonly id?: string
  readonly checked: boolean
  readonly onCheckedChange: (checked: boolean) => void
  readonly ariaLabel?: string
  readonly disabled?: boolean
  readonly className?: string
}

/** Custom-styled checkbox replacing native browser checkboxes. */
export function Checkbox({
  id,
  checked,
  onCheckedChange,
  ariaLabel,
  disabled = false,
  className,
}: CheckboxProps) {
  return (
    <CheckboxPrimitive.Root
      id={id}
      className={cn('dsb-ui-checkbox', className)}
      checked={checked}
      disabled={disabled}
      aria-label={ariaLabel}
      onCheckedChange={next => { onCheckedChange(next === true) }}
    >
      <CheckboxPrimitive.Indicator className="dsb-ui-checkbox-ind">
        <Check size={11} strokeWidth={2.5} aria-hidden="true" />
      </CheckboxPrimitive.Indicator>
    </CheckboxPrimitive.Root>
  )
}
