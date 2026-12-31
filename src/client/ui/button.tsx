/**
 * Reusable button, icon button, and spinner primitives.
 *
 * @module dsh-sqlboy/client/ui/button
 */

import type { ButtonHTMLAttributes, ReactNode, Ref } from 'react'
import { cn } from './cn.js'

/** Visual style variant for {@link Button}. */
export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'dms' | 'dms-soft' | 'run'

/** Size scale for {@link Button} and {@link IconButton}. */
export type ButtonSize = 'xs' | 'sm' | 'md'

/** Inline circular loading indicator. */
export function Spinner({ invert = false, className }: { readonly invert?: boolean; readonly className?: string }) {
  return <span className={cn('dsb-spinner', invert && 'dsb-spinner-invert', className)} aria-hidden="true" />
}

/** Props for {@link Button}. */
export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  readonly variant?: ButtonVariant
  readonly size?: ButtonSize
  readonly loading?: boolean
  readonly active?: boolean
  readonly icon?: ReactNode
  readonly trailingIcon?: ReactNode
  readonly ref?: Ref<HTMLButtonElement>
}

/** Standardized action button following the workbench height and radius tokens. */
export function Button({
  variant = 'secondary',
  size = 'sm',
  loading = false,
  active,
  icon,
  trailingIcon,
  className,
  disabled,
  type = 'button',
  children,
  ...rest
}: ButtonProps) {
  return (
    <button
      type={type}
      className={cn('dsb-ui-btn', className)}
      data-variant={variant}
      data-size={size}
      data-loading={loading ? 'true' : undefined}
      {...(active === undefined ? {} : { 'aria-pressed': active })}
      disabled={disabled || loading}
      {...rest}
    >
      {loading ? <Spinner invert={variant === 'primary' || variant === 'dms' || variant === 'run'} /> : icon}
      {children}
      {trailingIcon}
    </button>
  )
}

/** Props for {@link IconButton}. */
export interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  readonly variant?: 'ghost' | 'secondary' | 'danger'
  readonly size?: ButtonSize
  readonly loading?: boolean
  readonly label: string
  readonly ref?: Ref<HTMLButtonElement>
}

/** Square icon-only button with required accessible label. */
export function IconButton({
  variant = 'ghost',
  size = 'sm',
  loading = false,
  label,
  className,
  disabled,
  type = 'button',
  children,
  ...rest
}: IconButtonProps) {
  return (
    <button
      type={type}
      className={cn('dsb-ui-icon-btn', className)}
      data-variant={variant}
      data-size={size}
      data-loading={loading ? 'true' : undefined}
      aria-label={label}
      disabled={disabled || loading}
      {...rest}
    >
      {children}
    </button>
  )
}
