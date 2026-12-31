/**
 * Accessible modal dialog built on `@radix-ui/react-dialog`, plus a pure
 * non-portaled {@link DialogShell} for SSR testing and shared layout chrome.
 *
 * @module dsh-sqlboy/client/ui/dialog
 */

import * as DialogPrimitive from '@radix-ui/react-dialog'
import { useId, type KeyboardEvent, type ReactNode } from 'react'
import { IconButton } from './button.js'
import { cn } from './cn.js'
import { ICON_STROKE, X } from './icons.js'

/** Width preset for {@link ModalDialog} and {@link DialogShell}. */
export type DialogSize = 'md' | 'lg' | 'xl'

/** Props for {@link DialogShell}. */
export interface DialogShellProps {
  readonly title: string
  readonly titleId?: string
  readonly titleIcon?: ReactNode
  readonly headerExtra?: ReactNode
  readonly footer?: ReactNode
  readonly size?: DialogSize
  readonly closeLabel: string
  readonly onClose: () => void
  readonly className?: string
  readonly bodyClassName?: string
  readonly children: ReactNode
  readonly onKeyDown?: (event: KeyboardEvent<HTMLDivElement>) => void
}

/** Pure modal dialog frame (header, scrollable body, optional footer) safe for Node SSR. */
export function DialogShell({
  title,
  titleId,
  titleIcon,
  headerExtra,
  footer,
  size = 'md',
  closeLabel,
  onClose,
  className,
  bodyClassName,
  children,
  onKeyDown,
}: DialogShellProps) {
  const generatedId = useId()
  const resolvedTitleId = titleId ?? generatedId

  return (
    <div
      className={cn('dsb-ui-dialog', className)}
      data-size={size}
      role="dialog"
      aria-modal="true"
      aria-labelledby={resolvedTitleId}
      onClick={event => { event.stopPropagation() }}
      onKeyDown={event => {
        event.stopPropagation()
        if (onKeyDown !== undefined) {
          onKeyDown(event)
          if (event.defaultPrevented) return
        }
        if (event.key === 'Escape') {
          event.preventDefault()
          onClose()
        }
      }}
    >
      <header className="dsb-ui-dialog-head">
        <div className="dsb-ui-dialog-title">
          {titleIcon !== undefined ? (
            <span className="dsb-ui-dialog-icon" aria-hidden="true">{titleIcon}</span>
          ) : null}
          <strong id={resolvedTitleId}>{title}</strong>
        </div>
        {headerExtra}
        <IconButton
          variant="ghost"
          size="sm"
          label={closeLabel}
          className="dsb-ui-dialog-close"
          onClick={onClose}
        >
          <X size={15} strokeWidth={ICON_STROKE} aria-hidden="true" />
        </IconButton>
      </header>
      <div className={cn('dsb-ui-dialog-body', bodyClassName)}>
        {children}
      </div>
      {footer !== undefined ? (
        <footer className="dsb-ui-dialog-foot">
          {footer}
        </footer>
      ) : null}
    </div>
  )
}

/** Props for {@link ModalDialog}. */
export interface ModalDialogProps {
  readonly open: boolean
  readonly onOpenChange: (open: boolean) => void
  readonly title: string
  readonly titleIcon?: ReactNode
  readonly headerExtra?: ReactNode
  readonly description?: string
  readonly size?: DialogSize
  readonly closeLabel: string
  readonly footer?: ReactNode
  readonly className?: string
  readonly bodyClassName?: string
  readonly children: ReactNode
}

/** Portaled modal dialog with Radix focus trap, Escape dismissal, and scroll lock. */
export function ModalDialog({
  open,
  onOpenChange,
  title,
  titleIcon,
  headerExtra,
  description,
  size = 'md',
  closeLabel,
  footer,
  className,
  bodyClassName,
  children,
}: ModalDialogProps) {
  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <div className="dsb-root" data-dsb-portal="dialog">
          <DialogPrimitive.Overlay className="dsb-ui-dialog-overlay" />
          <DialogPrimitive.Content
            className={cn('dsb-ui-dialog dsb-ui-dialog-floating', className)}
            data-size={size}
            {...(description === undefined ? { 'aria-describedby': undefined } : {})}
            onKeyDown={event => {
              // Prevent DSH host shortcuts (e.g. card Cmd/Ctrl+Enter) from firing behind the dialog.
              event.stopPropagation()
            }}
          >
            <header className="dsb-ui-dialog-head">
              <div className="dsb-ui-dialog-title">
                {titleIcon !== undefined ? (
                  <span className="dsb-ui-dialog-icon" aria-hidden="true">{titleIcon}</span>
                ) : null}
                <DialogPrimitive.Title className="dsb-ui-dialog-heading">{title}</DialogPrimitive.Title>
              </div>
              {headerExtra}
              <DialogPrimitive.Close asChild>
                <IconButton
                  variant="ghost"
                  size="sm"
                  label={closeLabel}
                  className="dsb-ui-dialog-close"
                >
                  <X size={15} strokeWidth={ICON_STROKE} aria-hidden="true" />
                </IconButton>
              </DialogPrimitive.Close>
            </header>
            {description !== undefined ? (
              <DialogPrimitive.Description className="dsb-ui-dialog-desc">
                {description}
              </DialogPrimitive.Description>
            ) : null}
            <div className={cn('dsb-ui-dialog-body', bodyClassName)}>
              {children}
            </div>
            {footer !== undefined ? (
              <footer className="dsb-ui-dialog-foot">
                {footer}
              </footer>
            ) : null}
          </DialogPrimitive.Content>
        </div>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  )
}
