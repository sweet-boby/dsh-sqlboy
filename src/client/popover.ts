/**
 * One popover at a time, owned by whoever created it.
 *
 * The Host renders the conversation; this element is appended to the document
 * body so it can escape the result panel's scroll container, and it is removed
 * on any dismissal path: outside pointer, Escape, scroll, or disposal.
 *
 * @module dsh-sqlboy/client/popover
 */

/** How a popover is anchored and styled. */
export interface PopoverOptions {
  /** Extra class names for the surface. */
  readonly className?: string
  /** Edge of the anchor the surface aligns to. */
  readonly align?: 'left' | 'right'
  /** Whether a pointer press outside the surface closes it. */
  readonly dismissOnPointer?: boolean
}

/** A single dismissible surface. */
export class Popover {
  private surface: HTMLElement | null = null
  private detach: (() => void) | null = null

  /** Whether a surface is currently open. */
  get isOpen(): boolean {
    return this.surface !== null
  }

  /**
   * Show a surface under an anchor, replacing any open one.
   * @param content - the element to display.
   * @param anchor - element the surface aligns to.
   * @param options - styling and dismissal.
   */
  open(content: HTMLElement, anchor: HTMLElement, options: PopoverOptions = {}): void {
    this.close()
    const surface = document.createElement('div')
    surface.className = options.className === undefined ? 'dsb-pop' : 'dsb-pop ' + options.className
    surface.append(content)
    document.body.append(surface)
    place(surface, anchor, options.align ?? 'left')
    this.surface = surface
    this.detach = listen(surface, () => { this.close() }, options.dismissOnPointer ?? true)
  }

  /** Fit the open surface again after its content changes. */
  reposition(anchor: HTMLElement): void {
    if (this.surface !== null) place(this.surface, anchor, 'left')
  }

  /** Remove the surface. */
  close(): void {
    this.detach?.()
    this.detach = null
    this.surface?.remove()
    this.surface = null
  }

  /** Close and release every listener. */
  dispose(): void {
    this.close()
  }
}

/** Attach the dismissal listeners; returns their remover. */
function listen(surface: HTMLElement, close: () => void, dismissOnPointer: boolean): () => void {
  const onPointer = (event: Event): void => {
    const target = event.target
    if (target instanceof Node && surface.contains(target)) return
    close()
  }
  const onKey = (event: Event): void => {
    const keyboard = event as KeyboardEvent
    if (keyboard.key !== 'Escape') return
    close()
  }
  const onScroll = (event: Event): void => {
    if (event.target instanceof Node && surface.contains(event.target)) return
    close()
  }
  // The press that opens the surface must not also dismiss it, so the listener
  // is attached after the current event loop turn.
  const timer = window.setTimeout(() => {
    if (dismissOnPointer) document.addEventListener('pointerdown', onPointer, true)
    document.addEventListener('keydown', onKey, true)
    window.addEventListener('scroll', onScroll, true)
    window.addEventListener('resize', onScroll)
  }, 0)
  return () => {
    window.clearTimeout(timer)
    document.removeEventListener('pointerdown', onPointer, true)
    document.removeEventListener('keydown', onKey, true)
    window.removeEventListener('scroll', onScroll, true)
    window.removeEventListener('resize', onScroll)
  }
}

/** Position a fixed surface under its anchor, kept inside the viewport. */
function place(surface: HTMLElement, anchor: HTMLElement, align: 'left' | 'right'): void {
  const rect = anchor.getBoundingClientRect()
  const margin = 8
  const gap = 6
  const width = surface.offsetWidth
  const height = surface.offsetHeight
  const left = align === 'right' ? rect.right - width : rect.left
  const maxLeft = Math.max(margin, window.innerWidth - width - margin)
  const maxTop = Math.max(margin, window.innerHeight - height - margin)
  const below = rect.bottom + gap
  const above = rect.top - height - gap
  const top = below <= maxTop || above < margin ? below : above
  surface.style.left = String(Math.max(margin, Math.min(left, maxLeft))) + 'px'
  surface.style.top = String(Math.max(margin, Math.min(top, maxTop))) + 'px'
}
