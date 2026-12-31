/**
 * Accessible floating popover built on `@radix-ui/react-popover` with an SSR
 * inline fallback so Node `renderToStaticMarkup` tests can inspect open panels.
 *
 * @module dsh-sqlboy/client/ui/popover
 */

import * as PopoverPrimitive from '@radix-ui/react-popover'
import * as TooltipPrimitive from '@radix-ui/react-tooltip'
import type { KeyboardEvent, ReactElement, ReactNode } from 'react'
import { cn } from './cn.js'

/** Props for {@link Popover}. */
export interface PopoverProps {
  readonly open?: boolean
  readonly defaultOpen?: boolean
  readonly onOpenChange?: (open: boolean) => void
  readonly trigger: ReactElement
  readonly triggerTooltip?: string
  readonly children: ReactNode
  readonly align?: 'start' | 'center' | 'end'
  readonly side?: 'top' | 'right' | 'bottom' | 'left'
  readonly sideOffset?: number
  readonly contentClassName?: string
  readonly ariaLabel?: string
  readonly grouped?: boolean
  readonly onOpenAutoFocus?: (event: Event) => void
  readonly onCloseAutoFocus?: (event: Event) => void
  readonly onContentKeyDown?: (event: KeyboardEvent<HTMLDivElement>) => void
}

/** Floating anchored popover isolated inside a `.dsb-root` portal container. */
export function Popover({
  open,
  defaultOpen,
  onOpenChange,
  trigger,
  triggerTooltip,
  children,
  align = 'start',
  side = 'bottom',
  sideOffset = 5,
  contentClassName,
  ariaLabel,
  grouped,
  onOpenAutoFocus,
  onCloseAutoFocus,
  onContentKeyDown,
}: PopoverProps) {
  const isBrowser = typeof document !== 'undefined'
  const showSsrInline = !isBrowser && (open === true || defaultOpen === true)
  const hasTooltip = triggerTooltip !== undefined && triggerTooltip.length > 0

  return (
    <PopoverPrimitive.Root
      {...(open === undefined ? {} : { open })}
      {...(defaultOpen === undefined ? {} : { defaultOpen })}
      {...(onOpenChange === undefined ? {} : { onOpenChange })}
    >
      {hasTooltip ? (
        <TooltipPrimitive.Root>
          <PopoverPrimitive.Trigger asChild>
            <TooltipPrimitive.Trigger asChild>
              {trigger}
            </TooltipPrimitive.Trigger>
          </PopoverPrimitive.Trigger>
          {isBrowser ? (
            <TooltipPrimitive.Portal>
              <div className="dsb-root" data-dsb-portal="tooltip">
                <TooltipPrimitive.Content
                  side="top"
                  sideOffset={6}
                  collisionPadding={8}
                  className="dsb-ui-tooltip"
                >
                  {triggerTooltip}
                </TooltipPrimitive.Content>
              </div>
            </TooltipPrimitive.Portal>
          ) : null}
        </TooltipPrimitive.Root>
      ) : (
        <PopoverPrimitive.Trigger asChild>{trigger}</PopoverPrimitive.Trigger>
      )}
      {isBrowser ? (
        <PopoverPrimitive.Portal>
          <div className="dsb-root" data-dsb-portal="popover">
            <PopoverPrimitive.Content
              align={align}
              side={side}
              sideOffset={sideOffset}
              collisionPadding={8}
              aria-label={ariaLabel}
              data-grouped={grouped ? 'true' : undefined}
              className={cn('dsb-ui-popover-content', contentClassName)}
              {...(onOpenAutoFocus === undefined ? {} : { onOpenAutoFocus })}
              {...(onCloseAutoFocus === undefined ? {} : { onCloseAutoFocus })}
              {...(onContentKeyDown === undefined ? {} : { onKeyDown: onContentKeyDown })}
            >
              {children}
            </PopoverPrimitive.Content>
          </div>
        </PopoverPrimitive.Portal>
      ) : showSsrInline ? (
        <div
          role="dialog"
          aria-label={ariaLabel}
          data-grouped={grouped ? 'true' : undefined}
          className={cn('dsb-ui-popover-content', contentClassName)}
        >
          {children}
        </div>
      ) : null}
    </PopoverPrimitive.Root>
  )
}
