/**
 * Desktop-mouse horizontal scrolling helpers: explicit `Shift + wheel`
 * translation and middle-button drag-to-pan for wide SQL blocks, editors, and
 * result grids.
 *
 * @module dsh-sqlboy/client/ui/mouse-scroll
 */

/** Minimal wheel event fields needed to compute a horizontal scroll delta. */
export interface HorizontalWheelInput {
  readonly shiftKey: boolean
  readonly ctrlKey: boolean
  readonly metaKey: boolean
  readonly deltaX: number
  readonly deltaY: number
  readonly deltaMode: number
}

/**
 * Convert a `Shift + wheel` vertical delta into pixel horizontal scrolling.
 * Returns `null` when the browser should handle the event normally (no Shift,
 * zoom modifiers pressed, no horizontal overflow, or native macOS `deltaX`
 * already dominates).
 *
 * @param event - wheel event payload.
 * @param clientWidth - visible container width in pixels.
 * @param scrollWidth - total scrollable width in pixels.
 * @returns pixel delta to add to `scrollLeft`, or `null` to skip.
 */
export function resolveHorizontalWheelDelta(
  event: HorizontalWheelInput,
  clientWidth: number,
  scrollWidth: number,
): number | null {
  if (!event.shiftKey || event.ctrlKey || event.metaKey) return null
  if (scrollWidth <= clientWidth) return null
  if (event.deltaY === 0) return null
  if (Math.abs(event.deltaX) > Math.abs(event.deltaY)) return null
  if (event.deltaMode === 1) return event.deltaY * 20
  if (event.deltaMode === 2) return event.deltaY * Math.max(120, clientWidth * 0.85)
  return event.deltaY
}

function isAnchorTarget(target: EventTarget | null): boolean {
  return target !== null
    && typeof target === 'object'
    && 'closest' in target
    && typeof (target as { closest: unknown }).closest === 'function'
    && (target as { closest: (selector: string) => unknown }).closest('a[href]') !== null
}

/**
 * Attach explicit `Shift + wheel` horizontal scrolling and middle-button
 * drag-to-pan to a scrollable container. Never intercepts middle-clicks on
 * links (`a[href]`).
 *
 * @param el - scrollable element.
 * @returns cleanup disposer removing every attached listener.
 */
export function attachMouseHorizontalScroll(el: HTMLElement): () => void {
  const win = el.ownerDocument?.defaultView ?? (typeof window === 'undefined' ? null : window)
  let panning = false
  let didPan = false
  let startX = 0
  let startY = 0
  let startLeft = 0
  let startTop = 0

  const onWheel = (event: WheelEvent): void => {
    const delta = resolveHorizontalWheelDelta(event, el.clientWidth, el.scrollWidth)
    if (delta === null) return
    event.preventDefault()
    const maxScrollLeft = Math.max(0, el.scrollWidth - el.clientWidth)
    el.scrollLeft = Math.max(0, Math.min(maxScrollLeft, el.scrollLeft + delta))
  }

  const onMouseMove = (event: MouseEvent): void => {
    if (!panning) return
    const dx = event.clientX - startX
    const dy = event.clientY - startY
    if (Math.abs(dx) > 2 || Math.abs(dy) > 2) didPan = true
    const maxLeft = Math.max(0, el.scrollWidth - el.clientWidth)
    const maxTop = Math.max(0, el.scrollHeight - el.clientHeight)
    el.scrollLeft = Math.max(0, Math.min(maxLeft, startLeft - dx))
    el.scrollTop = Math.max(0, Math.min(maxTop, startTop - dy))
  }

  const stopPan = (): void => {
    if (!panning) return
    panning = false
    delete el.dataset.dsbPanning
    win?.removeEventListener('mousemove', onMouseMove)
    win?.removeEventListener('mouseup', stopPan)
    win?.removeEventListener('blur', stopPan)
  }

  const onMouseDown = (event: MouseEvent): void => {
    if (event.button !== 1) return
    if (isAnchorTarget(event.target)) return
    const canScrollX = el.scrollWidth > el.clientWidth
    const canScrollY = el.scrollHeight > el.clientHeight
    if (!canScrollX && !canScrollY) return
    event.preventDefault()
    panning = true
    didPan = false
    startX = event.clientX
    startY = event.clientY
    startLeft = el.scrollLeft
    startTop = el.scrollTop
    el.dataset.dsbPanning = 'true'
    win?.addEventListener('mousemove', onMouseMove)
    win?.addEventListener('mouseup', stopPan)
    win?.addEventListener('blur', stopPan)
  }

  const onAuxClick = (event: MouseEvent): void => {
    if (event.button !== 1) return
    if (didPan || !isAnchorTarget(event.target)) {
      event.preventDefault()
    }
    didPan = false
  }

  el.addEventListener('wheel', onWheel, { passive: false })
  el.addEventListener('mousedown', onMouseDown)
  el.addEventListener('auxclick', onAuxClick)

  return () => {
    stopPan()
    el.removeEventListener('wheel', onWheel)
    el.removeEventListener('mousedown', onMouseDown)
    el.removeEventListener('auxclick', onAuxClick)
  }
}
