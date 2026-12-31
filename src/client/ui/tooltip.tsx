/**
 * Accessible delayed tooltip built on `@radix-ui/react-tooltip`.
 *
 * @module dsh-sqlboy/client/ui/tooltip
 */

import * as TooltipPrimitive from '@radix-ui/react-tooltip'
import type { ReactElement, ReactNode } from 'react'
import { cn } from './cn.js'

/** Shared tooltip provider configured for crisp workbench hover timing. */
export function TooltipProvider({ children }: { readonly children: ReactNode }) {
  return (
    <TooltipPrimitive.Provider delayDuration={350} skipDelayDuration={120}>
      {children}
    </TooltipPrimitive.Provider>
  )
}

/** Props for {@link Tooltip}. */
export interface TooltipProps {
  readonly content: ReactNode
  readonly side?: 'top' | 'bottom' | 'left' | 'right'
  readonly sideOffset?: number
  readonly className?: string
  readonly children: ReactElement
}

/** Hover/focus tooltip replacing browser native `title` tooltips on toolbar controls. */
export function Tooltip({
  content,
  side = 'top',
  sideOffset = 6,
  className,
  children,
}: TooltipProps) {
  if (content === null || content === undefined || content === '') return children
  return (
    <TooltipPrimitive.Root>
      <TooltipPrimitive.Trigger asChild>{children}</TooltipPrimitive.Trigger>
      {typeof document !== 'undefined' ? (
        <TooltipPrimitive.Portal>
          <div className="dsb-root" data-dsb-portal="tooltip">
            <TooltipPrimitive.Content
              side={side}
              sideOffset={sideOffset}
              collisionPadding={8}
              className={cn('dsb-ui-tooltip', className)}
            >
              {content}
            </TooltipPrimitive.Content>
          </div>
        </TooltipPrimitive.Portal>
      ) : null}
    </TooltipPrimitive.Root>
  )
}
