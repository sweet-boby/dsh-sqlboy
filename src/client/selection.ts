export interface SourceSelection {
  readonly from: number
  readonly to: number
}

/** Map a selection wholly within a rendered fence to offsets in its textContent. */
export function readSourceSelection(code: HTMLElement): SourceSelection | 'cross-fence' | null {
  const selection = window.getSelection()
  if (selection === null || selection.isCollapsed || selection.rangeCount !== 1) return null
  const range = selection.getRangeAt(0)
  const startsHere = code.contains(range.startContainer)
  const endsHere = code.contains(range.endContainer)
  if (!startsHere || !endsHere) return range.intersectsNode(code) ? 'cross-fence' : null
  const text = range.toString()
  if (!text.trim()) return null
  const prefix = code.ownerDocument.createRange()
  prefix.selectNodeContents(code)
  prefix.setEnd(range.startContainer, range.startOffset)
  const from = prefix.toString().length
  return { from, to: from + text.length }
}
