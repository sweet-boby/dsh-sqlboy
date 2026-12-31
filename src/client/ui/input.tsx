/**
 * Text input, search input, textarea, custom number stepper, and labeled field
 * primitives. Eliminates native browser number spinners and resize handles.
 *
 * @module dsh-sqlboy/client/ui/input
 */

import type { InputHTMLAttributes, KeyboardEvent, ReactNode, Ref, TextareaHTMLAttributes } from 'react'
import { Spinner } from './button.js'
import { cn } from './cn.js'
import { ICON_STROKE, Minus, Plus, Search, X } from './icons.js'

/** Props for {@link TextInput}. */
export interface TextInputProps extends InputHTMLAttributes<HTMLInputElement> {
  readonly ref?: Ref<HTMLInputElement>
  readonly error?: boolean
}

/** Single-line text input styled with workbench tokens. */
export function TextInput({ className, error, type = 'text', ...rest }: TextInputProps) {
  return (
    <input
      type={type}
      className={cn('dsb-ui-input', className)}
      data-error={error ? 'true' : undefined}
      {...rest}
    />
  )
}

/** Props for {@link SearchInput}. */
export interface SearchInputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'type' | 'onChange'> {
  readonly value: string
  readonly onValueChange: (value: string) => void
  readonly clearLabel: string
  readonly loading?: boolean
  readonly onClear?: () => void
  readonly ref?: Ref<HTMLInputElement>
}

/** Search input with leading search icon, optional spinner, and clear button. */
export function SearchInput({
  value,
  onValueChange,
  clearLabel,
  loading = false,
  onClear,
  className,
  disabled,
  ...rest
}: SearchInputProps) {
  return (
    <div className={cn('dsb-ui-search-wrap', className)}>
      <Search className="dsb-ui-search-icon" size={13} strokeWidth={ICON_STROKE} aria-hidden="true" />
      <input
        type="text"
        className="dsb-ui-input dsb-ui-search-input"
        value={value}
        disabled={disabled}
        autoComplete="off"
        spellCheck={false}
        onChange={event => { onValueChange(event.currentTarget.value) }}
        {...rest}
      />
      {loading ? (
        <Spinner className="dsb-ui-search-trailing" />
      ) : value.length > 0 && !disabled ? (
        <button
          type="button"
          className="dsb-ui-search-clear"
          aria-label={clearLabel}
          onMouseDown={event => { event.preventDefault() }}
          onClick={() => {
            onValueChange('')
            onClear?.()
          }}
        >
          <X size={12} strokeWidth={ICON_STROKE} aria-hidden="true" />
        </button>
      ) : null}
    </div>
  )
}

/** Props for {@link TextArea}. */
export interface TextAreaProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  readonly error?: boolean
  readonly ref?: Ref<HTMLTextAreaElement>
}

/** Multi-line prose textarea with no native resize chrome. */
export function TextArea({ className, error, ...rest }: TextAreaProps) {
  return (
    <textarea
      className={cn('dsb-ui-textarea', className)}
      data-error={error ? 'true' : undefined}
      {...rest}
    />
  )
}

/** Props for {@link NumberStepper}. */
export interface NumberStepperProps {
  readonly id?: string
  readonly value: string
  readonly onValueChange: (value: string) => void
  readonly min?: number
  readonly max?: number
  readonly step?: number
  readonly suffix?: string
  readonly placeholder?: string
  readonly ariaLabel?: string
  readonly decrementLabel?: string
  readonly incrementLabel?: string
  readonly disabled?: boolean
  readonly error?: boolean
  readonly className?: string
}

/** Custom numeric input with `-` / `+` buttons and unit suffix (zero browser spinners). */
export function NumberStepper({
  id,
  value,
  onValueChange,
  min = 0,
  max,
  step = 1,
  suffix,
  placeholder,
  ariaLabel,
  decrementLabel = 'Decrease',
  incrementLabel = 'Increase',
  disabled = false,
  error = false,
  className,
}: NumberStepperProps) {
  const numeric = Number(value.trim())
  const hasNumeric = value.trim().length > 0 && Number.isFinite(numeric)

  const clamp = (next: number): number => {
    let bounded = Math.max(min, next)
    if (max !== undefined) bounded = Math.min(max, bounded)
    return bounded
  }

  const nudge = (delta: number): void => {
    if (disabled) return
    const base = hasNumeric ? numeric : Math.max(0, min - (delta > 0 ? step : 0))
    onValueChange(String(clamp(base + delta)))
  }

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    if (event.key === 'ArrowUp') {
      event.preventDefault()
      nudge(step)
    } else if (event.key === 'ArrowDown') {
      event.preventDefault()
      nudge(-step)
    }
  }

  const atMin = hasNumeric && numeric <= min
  const atMax = max !== undefined && hasNumeric && numeric >= max

  return (
    <div
      className={cn('dsb-ui-stepper', className)}
      data-disabled={disabled ? 'true' : undefined}
      data-error={error ? 'true' : undefined}
    >
      <button
        type="button"
        className="dsb-ui-stepper-btn"
        aria-label={decrementLabel}
        disabled={disabled || atMin}
        onClick={() => { nudge(-step) }}
      >
        <Minus size={12} strokeWidth={ICON_STROKE} aria-hidden="true" />
      </button>
      <div className="dsb-ui-stepper-core">
        <input
          id={id}
          type="text"
          inputMode="numeric"
          pattern="[0-9]*"
          className="dsb-ui-stepper-input"
          value={value}
          placeholder={placeholder}
          aria-label={ariaLabel}
          disabled={disabled}
          onKeyDown={onKeyDown}
          onChange={event => {
            const cleaned = event.currentTarget.value.replace(/[^\d]/g, '')
            onValueChange(cleaned)
          }}
        />
        {suffix !== undefined && suffix.length > 0 ? (
          <span className="dsb-ui-stepper-suffix" aria-hidden="true">{suffix}</span>
        ) : null}
      </div>
      <button
        type="button"
        className="dsb-ui-stepper-btn"
        aria-label={incrementLabel}
        disabled={disabled || atMax}
        onClick={() => { nudge(step) }}
      >
        <Plus size={12} strokeWidth={ICON_STROKE} aria-hidden="true" />
      </button>
    </div>
  )
}

/** Props for {@link Field}. */
export interface FieldProps {
  readonly label: string
  readonly htmlFor?: string
  readonly required?: boolean
  readonly optionalText?: string
  readonly hint?: ReactNode
  readonly error?: ReactNode
  readonly className?: string
  readonly children: ReactNode
}

/** Form field wrapper with aligned label, required marker, optional note, and message slots. */
export function Field({
  label,
  htmlFor,
  required = false,
  optionalText,
  hint,
  error,
  className,
  children,
}: FieldProps) {
  return (
    <div className={cn('dsb-ui-field', className)}>
      <div className="dsb-ui-field-head">
        {htmlFor !== undefined ? (
          <label className="dsb-ui-label" htmlFor={htmlFor}>
            {label}
            {required ? <span className="dsb-ui-req" aria-hidden="true">*</span> : null}
          </label>
        ) : (
          <span className="dsb-ui-label">
            {label}
            {required ? <span className="dsb-ui-req" aria-hidden="true">*</span> : null}
          </span>
        )}
        {optionalText !== undefined && optionalText.length > 0 ? (
          <span className="dsb-ui-opt">{optionalText}</span>
        ) : null}
      </div>
      {children}
      {error !== undefined && error !== null && error !== false ? (
        <div className="dsb-ui-field-error" role="alert">{error}</div>
      ) : hint !== undefined && hint !== null && hint !== false ? (
        <div className="dsb-ui-field-hint">{hint}</div>
      ) : null}
    </div>
  )
}
