/**
 * Semantic status badge primitive.
 *
 * @module dsh-sqlboy/client/ui/badge
 */

import type { ReactNode } from 'react'
import { cn } from './cn.js'

/** Semantic visual tone for {@link Badge}. */
export type BadgeTone = 'neutral' | 'info' | 'ok' | 'warn' | 'danger' | 'dms' | 'sls' | 'prod'

/** Props for {@link Badge}. */
export interface BadgeProps {
  readonly tone?: BadgeTone
  readonly size?: 'xs' | 'sm'
  readonly mono?: boolean
  readonly dot?: boolean
  readonly className?: string
  readonly children: ReactNode
}

/** Compact pill badge used for environments, engines, order statuses, and counters. */
export function Badge({
  tone = 'neutral',
  size = 'sm',
  mono = false,
  dot = false,
  className,
  children,
}: BadgeProps) {
  return (
    <span
      className={cn('dsb-ui-badge', className)}
      data-tone={tone}
      data-size={size}
      data-mono={mono ? 'true' : undefined}
    >
      {dot ? <span className="dsb-ui-badge-dot" aria-hidden="true" /> : null}
      {children}
    </span>
  )
}
