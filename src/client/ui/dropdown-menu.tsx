/**
 * Accessible dropdown action menu built on `@radix-ui/react-dropdown-menu`.
 *
 * @module dsh-sqlboy/client/ui/dropdown-menu
 */

import * as DropdownMenuPrimitive from '@radix-ui/react-dropdown-menu'
import type { ReactElement, ReactNode } from 'react'
import { cn } from './cn.js'

/** One clickable action item inside {@link DropdownMenu}. */
export interface DropdownMenuItem {
  readonly id: string
  readonly label: string
  readonly icon?: ReactNode
  readonly onSelect: () => void
  readonly disabled?: boolean
  readonly danger?: boolean
}

/** Props for {@link DropdownMenu}. */
export interface DropdownMenuProps {
  readonly trigger: ReactElement
  readonly items: readonly DropdownMenuItem[]
  readonly align?: 'start' | 'center' | 'end'
  readonly sideOffset?: number
  readonly ariaLabel?: string
  readonly className?: string
}

/** Action menu triggered by a button (for export formats, row actions, etc.). */
export function DropdownMenu({
  trigger,
  items,
  align = 'end',
  sideOffset = 4,
  ariaLabel,
  className,
}: DropdownMenuProps) {
  return (
    <DropdownMenuPrimitive.Root>
      <DropdownMenuPrimitive.Trigger asChild>{trigger}</DropdownMenuPrimitive.Trigger>
      <DropdownMenuPrimitive.Portal>
        <div className="dsb-root" data-dsb-portal="menu">
          <DropdownMenuPrimitive.Content
            align={align}
            sideOffset={sideOffset}
            collisionPadding={8}
            aria-label={ariaLabel}
            className={cn('dsb-ui-menu-content', className)}
          >
            {items.map(item => (
              <DropdownMenuPrimitive.Item
                key={item.id}
                disabled={item.disabled}
                data-danger={item.danger ? 'true' : undefined}
                className="dsb-ui-menu-item"
                onSelect={() => { item.onSelect() }}
              >
                {item.icon}
                <span>{item.label}</span>
              </DropdownMenuPrimitive.Item>
            ))}
          </DropdownMenuPrimitive.Content>
        </div>
      </DropdownMenuPrimitive.Portal>
    </DropdownMenuPrimitive.Root>
  )
}
